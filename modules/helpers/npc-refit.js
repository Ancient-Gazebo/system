/**
 * NPC refit (6.0.9): bring the items of older NPCs up to date with today's modifiers and automation, while
 * every number on their sheets stays what it is. The window is apps/npc-refit.js; nothing here draws.
 *
 * NPCs made before the item automation carry cybernetics with no modifiers (or not installed), attachments
 * that are only a name, qualities that do nothing, armour that is not really worn. Their sheets were
 * corrected by hand instead: the soak of an armoured NPC already counts its armour. So a modifier cannot
 * simply be added, it would count twice.
 *
 * How it works, per NPC:
 *   1. `planActor` compares its items with the Items directory's copies (then the import compendiums) and
 *      lists changes. Each one only edits a copy of the actor's data; a hand-made modifier is never replaced.
 *   2. `resolve` prepares two throwaway actors, one from the data as it is and one with the changes, and
 *      compares every number the sheets show. One that moved gets its STORED value lowered (or raised) by the
 *      same amount: characteristics first, then the items' own stats, then the rest, since the earlier ones
 *      feed the later ones. A number that cannot be kept that way (a skill at rank 0 cannot be stored as -1)
 *      drops the modifier that moves it, unless the GM lets that number rise (`plan.allow`).
 *   3. `apply` plans once more from the live data, writes, and compares the live sheet with the plan. If they
 *      differ, the NPC is put back. Unlinked tokens with values of their own are kept level too.
 *   4. The record for Undo is `flags.starwarsffg.npcRefit` (a JSON string: it holds dotted paths).
 *
 * Writes carry `ffgNpcRefit`: ItemFFG#_onUpdate leaves the effects alone (they are written here) and
 * ActorFFG#_preUpdate does not move thresholds along with Brawn and Willpower.
 */
import ModifierHelpers from "./modifiers.js";
import ImportHelpers from "../importer/import-helpers.js";
import { isImportPack, isUniqueQuality } from "./copy-sync.js";
import { markDeleted } from "./update-operators.js";

const SYSTEM = "starwarsffg";
const L = "SWFFG.NpcRefit";
export const REFIT_FLAG = "npcRefit";
export const NPC_TYPES = ["minion", "rival", "nemesis"];
const SOURCE_TYPES = ["gear", "weapon", "armour", "talent", "itemattachment", "itemmodifier"];
/** The options of every write. A new object each time: Foundry stores the parent of a write in the one it is given. */
const writing = (more = {}) => ({ ffgNpcRefit: true, ...more });
/** How many applied runs an NPC remembers for Undo. */
const RECORDS = 3;

const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
/** The actor numbers kept, besides characteristics and skill ranks: id, path, the lowest it may be stored as. */
const ACTOR_NUMBERS = [
  ["soak", "system.stats.soak.value", 0],
  ["wounds", "system.stats.wounds.max", 1],
  ["strain", "system.stats.strain.max", 1],
  ["melee", "system.stats.defence.melee", 0],
  ["ranged", "system.stats.defence.ranged", 0],
  ["force", "system.stats.forcePool.max", 0],
];
const ITEM_NUMBERS = {
  weapon: ["damage", "crit", "range", "encumbrance", "hardpoints", "price", "rarity"],
  armour: ["soak", "defence", "encumbrance", "hardpoints", "price", "rarity"],
};

/* -------------------------------------------- */
/*  Small helpers                               */
/* -------------------------------------------- */

const t = (key, data) => (data ? game.i18n.format(`${L}.${key}`, data) : game.i18n.localize(`${L}.${key}`));
const get = (object, path) => foundry.utils.getProperty(object, path);
const set = (object, path, value) => foundry.utils.setProperty(object, path, value);
const int = (value) => parseInt(value, 10) || 0;
const clone = (value) => foundry.utils.deepClone(value);
const list = (value) => (Array.isArray(value) ? value : Object.values(value ?? {}));
const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const nameKey = (name) => String(name ?? "").toLowerCase().replace(/[^\p{L}\p{N}+-]/gu, "");
/** "Inaccurate (Weapons)", "Innacurate" and "Accurate Quality" all down to one spelling. */
function qualityKey(name) {
  return String(name ?? "").toLowerCase()
    .replace(/\((weapons?|armou?rs?)\)/g, "")
    .replace(/\b(quality|mod)\b/g, "")
    .replace(/[^a-z]/g, "")
    .replace(/(.)\1+/g, "$1");
}
/** An attachment's option by what it does: "Additional Damage Mod" and "Damage +1" are the same one. */
function optionKey(option) {
  if (/^unique mod/i.test(option?.name ?? "")) return "";
  return qualityKey(String(option?.name ?? "").replace(/\b(additional|increased?s?|decreased?s?|rank)\b/gi, ""));
}
const words = (text) => new Set(String(text ?? "").replace(/<[^>]+>/g, " ").toLowerCase().match(/\[?[a-z]{2,}\]?/g) ?? []);
/** Whether two rules texts say the same thing, give or take a few words. */
function sameText(a, b) {
  const [one, two] = [words(a), words(b)];
  if (!one.size || !two.size) return false;
  let shared = 0;
  for (const word of one) if (two.has(word)) shared += 1;
  return shared / Math.max(one.size, two.size) >= 0.65;
}

/** The modifiers in a list that do something: a `+0` does not, nor does a row under a key nothing reads. */
export function liveRows(attributes) {
  return Object.entries(attributes ?? {}).filter(([key, attr]) => {
    if (!attr || typeof attr !== "object" || typeof attr.mod !== "string" || !attr.mod || !attr.modtype) return false;
    if (attr.modtype !== "Career Skill" && !Number(attr.value)) return false;
    return key.startsWith("attr") || attr.modtype === "Weapon Stat" || attr.modtype === "Armor Stat";
  });
}
const rowSignature = (attr) => `${attr.modtype}|${attr.mod}`;
/** The rows of a source with new keys, made while planning so that a change adds the same ones every time. */
const newRows = (attributes) => liveRows(attributes).map(([, attr]) => ({ key: ImportHelpers.attrKey(), attr: clone(attr) }));

/** The actor paths a modifier writes to when `carrierType` holds it. */
function rowPaths(attr, carrierType) {
  try {
    return (ModifierHelpers.explodeMod(attr.modtype, attr.mod, carrierType) ?? [])
      .map((mod) => ModifierHelpers.getModKeyPath(mod.modType, mod.mod))
      .filter((path) => path && path !== "system.stats.encumbrance.value");
  } catch (err) {
    return [];
  }
}

/** A modifier in words: "Brawn +1", "Skill Boost: Perception +1". */
export function describeRow(attr) {
  const plain = ["Stat", "Stat All", "Characteristic", "Threshold", "Weapon Stat", "Armor Stat", "Roll Modifiers", "Result Modifiers", "Dice Modifiers"];
  const choice = Object.values(CONFIG.FFG?.allowableModifierChoices?.[attr.modtype] ?? {}).find((entry) => entry?.value === attr.mod);
  const label = game.i18n.localize(choice?.label ?? attr.mod);
  const amount = !Number.isFinite(Number(attr.value)) || typeof attr.value === "boolean" ? "" : ` ${Number(attr.value) >= 0 ? "+" : ""}${attr.value}`;
  return `${plain.includes(attr.modtype) ? "" : `${attr.modtype}: `}${label}${amount}`;
}
const describeRows = (rows, rank = 1) => rows.map((row) => describeRow(row.attr ?? row[1])).join(", ") + (rank > 1 ? ` (x${rank})` : "");

const hasEquip = (item) => ["gear", "weapon", "armour"].includes(item.type);
const isWorn = (item) => Boolean(item.system?.equippable?.equipped) && item.system?.equippable?.carried !== false;
const isCybernetic = (data) => Boolean(data?.flags?.[SYSTEM]?.config?.countsAsCybernetic);

/** Every place on an item that holds modifiers, with the rank they count at and whether they are installed. */
function scopesOf(item) {
  const scopes = [{ holder: item.system, rank: 1, active: true }];
  if (!["weapon", "armour"].includes(item.type)) return scopes;
  const rank = (entry) => Math.max(1, int(entry?.system?.rank));
  for (const quality of list(item.system?.itemmodifier)) if (quality?.system) scopes.push({ holder: quality.system, rank: rank(quality), active: true, quality });
  for (const attachment of list(item.system?.itemattachment)) {
    if (!attachment?.system) continue;
    scopes.push({ holder: attachment.system, rank: 1, active: true, attachment });
    for (const option of list(attachment.system.itemmodifier)) {
      if (option?.system) scopes.push({ holder: option.system, rank: rank(option), active: Boolean(option.system.active), option, attachment });
    }
  }
  return scopes;
}

/* -------------------------------------------- */
/*  Where the current version of an item is     */
/* -------------------------------------------- */

/** The Items directory and the import compendiums, looked up by name, link and import id. */
export class RefitLibrary {
  constructor() {
    this.world = new Map();
    this.packs = new Map();
    this.byUuid = new Map();
    this.byImport = new Map();
    this._qualities = new Map();
  }

  /** @param {Function} [onProgress]  called with `{done, total}` */
  static async load(onProgress) {
    const library = new RefitLibrary();
    for (const item of game.items) {
      if (SOURCE_TYPES.includes(item.type)) library._add(library.world, item);
    }
    const packs = game.packs.filter((pack) => pack.documentName === "Item" && isImportPack(pack));
    let done = 0;
    for (const pack of packs) {
      onProgress?.({ done, total: packs.length });
      done += 1;
      const index = await pack.getIndex({ fields: ["type"] });
      if (!index.some((entry) => SOURCE_TYPES.includes(entry.type))) continue;
      for (const doc of await pack.getDocuments()) if (SOURCE_TYPES.includes(doc.type)) library._add(library.packs, doc);
    }
    return library;
  }

  _add(map, doc) {
    const entry = { uuid: doc.uuid, type: doc.type, name: doc.name, data: null, doc };
    this.byUuid.set(doc.uuid, entry);
    const importId = doc.flags?.[SYSTEM]?.ffgimportid;
    if (importId && map === this.packs) this.byImport.set(`${doc.type}|${importId}`, entry);
    const key = `${doc.type}|${nameKey(doc.name)}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  }

  /** The entry's plain data, made once. */
  data(entry) {
    entry.data ??= entry.doc.toObject();
    return entry.data;
  }

  /**
   * The current versions of an owned item (or an installed attachment), best first: the Items directory's
   * copies of its name, the compendium entry it was made from, the compendium's of its name, and only then
   * the name without an NPC's own "(...)".
   */
  candidates(data, type = data.type, fits = () => true) {
    const link = data._stats?.compendiumSource;
    const linked = link ? this.byUuid.get(link) : null;
    const importId = data.flags?.[SYSTEM]?.ffgimportid;
    const out = [];
    const push = (entries) => {
      for (const entry of entries ?? []) {
        if (entry && entry.type === type && !out.includes(entry) && fits(this.data(entry))) out.push(entry);
      }
    };
    const byName = (name) => {
      const key = `${type}|${nameKey(name)}`;
      const world = [...(this.world.get(key) ?? [])].sort((a, b) => Number(b === linked) - Number(a === linked) || this._weight(b) - this._weight(a));
      push(world);
      return this.packs.get(key);
    };
    const packed = byName(data.name);
    // an item renamed for its NPC still knows where it came from
    push([linked, importId ? this.byImport.get(`${type}|${importId}`) : null]);
    push(packed);
    const bare = String(data.name ?? "").replace(/\s*\([^)]*\)\s*$/, "");
    if (!out.length && bare && bare !== data.name) push(byName(bare));
    return out.map((entry) => ({ entry, data: this.data(entry) }));
  }

  /** How much a copy says: two world items of one name are told apart by which holds modifiers. */
  _weight(entry) {
    const system = this.data(entry).system ?? {};
    return liveRows(system.attributes).length * 10 + list(system.itemmodifier).length;
  }

  /** The Items directory's quality of a name, for a weapon or armour, holding modifiers; null when none does. */
  quality(name, hostType) {
    const key = `${hostType}|${qualityKey(name)}`;
    if (!this._qualities.has(key)) {
      const kinds = hostType === "armour" ? ["armour"] : ["weapon", "shipweapon"];
      const wanted = qualityKey(name);
      const named = wanted ? [...this.world.values()].flat().filter((entry) => entry.type === "itemmodifier" && qualityKey(entry.name) === wanted
        && liveRows(this.data(entry).system?.attributes).length) : [];
      const kind = (entry) => this.data(entry).system?.type;
      this._qualities.set(key, named.find((entry) => kinds.includes(kind(entry))) ?? named.find((entry) => ["all", "", undefined, null].includes(kind(entry))) ?? null);
    }
    const entry = this._qualities.get(key);
    return entry ? { entry, data: this.data(entry) } : null;
  }
}

/* -------------------------------------------- */
/*  Planning                                    */
/* -------------------------------------------- */

/** Rows of `wanted` the item's own list does not already say by hand (a "Boost +1" typed in for Accurate). */
function notByHand(item, wanted) {
  const own = new Set(liveRows(item.system?.attributes).map(([, attr]) => rowSignature(attr)));
  return wanted.filter((row) => !own.has(rowSignature(row.attr)));
}

function addRows(ctx, change, item, holder, rows) {
  if (!holder.attributes || typeof holder.attributes !== "object") holder.attributes = {};
  for (const row of rows) {
    if (ctx.skip.has(row.key)) continue;
    holder.attributes[row.key] = clone(row.attr);
    ctx.added.set(row.key, { change: change.id, itemId: item._id });
  }
}

/** The qualities (and installed options) an item has already, by their plain name. */
function presentQualities(item) {
  const names = new Set(list(item.system?.itemmodifier).map((quality) => qualityKey(quality?.name)));
  for (const attachment of list(item.system?.itemattachment)) {
    for (const option of list(attachment?.system?.itemmodifier)) if (option?.system?.active) names.add(qualityKey(option.name));
  }
  names.delete("");
  return names;
}

/** What an installed attachment is missing, compared with its current version; null when nothing. */
function planAttachment(item, attachment, index, library, present) {
  const host = item.type;
  const fits = (data) => !data.system?.type || [host, "all", "generic"].includes(data.system.type) || (host === "weapon" && data.system.type === "shipweapon");
  const candidates = library.candidates({ ...attachment, type: "itemattachment" }, "itemattachment", fits);
  // the Items directory's copy decides, unless it is as empty as the NPC's
  const says = ({ data }) => liveRows(data.system?.attributes).length || list(data.system?.itemmodifier).length;
  const source = candidates.find(says) ?? candidates[0];
  const parts = [];
  const install = [];
  const base = !liveRows(attachment.system?.attributes).length && source ? notByHand(item, newRows(source.data.system?.attributes)) : [];
  if (base.length) parts.push(describeRows(base));

  // rows for the options the copy has, and the options it lacks
  const old = list(attachment.system?.itemmodifier);
  const fills = [];
  const adds = [];
  const claimed = new Map();
  const wanted = list(source?.data.system?.itemmodifier);
  const rowsFor = (option) => {
    if (liveRows(option?.system?.attributes).length) return newRows(option.system.attributes);
    const quality = library.quality(option?.name, host);
    return quality ? newRows(quality.data.system.attributes) : [];
  };
  for (const [at, option] of old.entries()) {
    const key = optionKey(option);
    const matches = wanted.filter((entry) => !claimed.has(entry) && ((key && optionKey(entry) === key) || (!key && sameText(option?.system?.description, entry?.system?.description || entry?.name))));
    // an old option of rank 2 stands for two of the current ones
    for (const match of matches.slice(0, Math.max(1, Math.abs(int(option?.system?.rank))))) claimed.set(match, at);
    if (liveRows(option?.system?.attributes).length || int(option?.system?.rank) < 0) continue;
    const model = matches.find((match) => liveRows(match?.system?.attributes).length);
    const rows = notByHand(item, rowsFor(model ?? { name: option?.name }));
    if (rows.length) {
      fills.push({ at, rows });
      if (option?.system?.active) parts.push(`${option.name}: ${describeRows(rows, int(option.system.rank))}`);
    }
  }
  const have = new Set(present);
  for (const option of wanted) {
    if (claimed.has(option)) continue;
    const copy = clone(option);
    copy.system ??= {};
    const key = qualityKey(copy.name);
    // an option the attachment comes with is installed, unless the item has that quality already
    const active = Boolean(copy.system.active) && !old.length && !have.has(key);
    copy.system.active = active;
    copy.system.attributes = {};
    if (active) {
      have.add(key);
      install.push(copy.name);
    }
    adds.push({ option: copy, rows: rowsFor(option) });
  }
  if (install.length) parts.push(t("Detail.Installs", { names: install.join(", ") }));
  if (adds.length > install.length) parts.push(t("Detail.Options", { count: adds.length - install.length }));
  if (!base.length && !fills.length && !adds.length) return { change: null, source, adds };

  return {
    source,
    adds,
    change: {
      id: `${item._id}|attachment|${index}`,
      kind: "attachment",
      label: t("Change.Attachment", { name: attachment.name }),
      detail: parts.join("; ") || t("Detail.OptionModifiers"),
      on: true,
      apply(data, ctx) {
        const target = list(data.system.itemattachment)[index];
        if (!target) return;
        target.system ??= {};
        addRows(ctx, this, data, target.system, base);
        const options = clone(list(target.system.itemmodifier));
        target.system.itemmodifier = options;
        for (const { at, rows } of fills) if (options[at]?.system) addRows(ctx, this, data, options[at].system, rows);
        for (const { option, rows } of adds) {
          const copy = clone(option);
          options.push(copy);
          addRows(ctx, this, data, copy.system, rows);
        }
      },
    },
  };
}

/** "Superior Weapon Customization" IS the Superior quality: install its option, which older copies left off. */
function planNamesake(item, attachment, index, library, plan, present) {
  const stored = list(attachment.system?.itemmodifier);
  const name = nameKey(attachment.name);
  const isNamesake = (option) => {
    const key = nameKey(String(option?.name ?? "").replace(/\([^)]*\)/g, ""));
    return key.length > 4 && name.startsWith(key) && !option?.system?.active;
  };
  const added = plan.adds.map((entry) => entry.option);
  const option = [...stored, ...added].find(isNamesake);
  if (!option || present.has(qualityKey(option.name))) return null;
  const at = stored.indexOf(option);
  const quality = at >= 0 && liveRows(option.system?.attributes).length ? option : library.quality(option.name, item.type)?.data;
  return {
    id: `${item._id}|install|${index}`,
    kind: "install",
    quality: option.name,
    label: t("Change.Install", { name: option.name }),
    detail: quality ? describeRows(liveRows(quality.system?.attributes)) : "",
    on: true,
    apply(data, ctx) {
      const options = list(list(data.system.itemattachment)[index]?.system?.itemmodifier);
      const target = options.find((entry) => entry?.name === option.name);
      if (!target) return;
      target.system.active = true;
      if (int(target.system.rank) < 1) target.system.rank = 1;
      ctx.sync(data, Object.keys(target.system.attributes ?? {}));
    },
  };
}

/** Stored soak and defence of an armour's own effect, or null when it has none of these changes. */
function inherentArmour(item) {
  const effect = list(item.effects).find((entry) => entry.name === "(inherent)");
  const changes = effect?.system?.changes ?? effect?.changes ?? [];
  const value = (path) => changes.filter((change) => change.key === path).reduce((sum, change) => sum + (Number(change.value) || 0), 0);
  return {
    effect,
    soak: value("system.stats.soak.value"),
    defence: Math.max(value("system.stats.defence.melee"), value("system.stats.defence.ranged")),
  };
}

const effectChanges = (effect) => effect.system?.changes ?? effect.changes ?? [];
const newEffect = (name, img, paths, value, disabled) => ({
  _id: foundry.utils.randomID(),
  name,
  img,
  disabled,
  transfer: true,
  system: { changes: paths.map((key) => ({ key, type: "add", value })) },
});

/** The changes one item could have, in the order they are applied. */
function planItem(item, actor, library) {
  const changes = [];
  const notes = [];
  if (!["gear", "weapon", "armour", "talent"].includes(item.type)) return { changes, notes };
  const candidates = library.candidates(item);
  const source = candidates[0];
  const withRows = candidates.find(({ data }) => liveRows(data.system?.attributes).length);
  const own = liveRows(item.system?.attributes);

  // the item's own modifiers
  if (withRows && !own.length) {
    const rows = newRows(withRows.data.system.attributes);
    changes.push({
      id: `${item._id}|modifiers`,
      kind: "modifiers",
      label: t("Change.Modifiers"),
      detail: describeRows(rows),
      on: true,
      apply(data, ctx) {
        addRows(ctx, this, data, data.system, rows);
      },
    });
  } else if (withRows && !same(own.map(([, attr]) => describeRow(attr)).sort(), liveRows(withRows.data.system.attributes).map(([, attr]) => describeRow(attr)).sort())) {
    notes.push(t("Note.OwnModifiers", { own: describeRows(own), current: describeRows(liveRows(withRows.data.system.attributes)) }));
  }

  if (["weapon", "armour"].includes(item.type)) {
    // qualities that are only a name
    const filled = [];
    for (const [index, quality] of list(item.system?.itemmodifier).entries()) {
      if (!quality?.system || liveRows(quality.system.attributes).length || int(quality.system.rank) < 0 || quality.system.active === false) continue;
      const model = library.quality(quality.name, item.type);
      if (!model) continue;
      const rows = notByHand(item, newRows(model.data.system.attributes));
      if (rows.length) filled.push({ index, rows, name: quality.name, rank: int(quality.system.rank) });
    }
    if (filled.length) {
      changes.push({
        id: `${item._id}|qualities`,
        kind: "qualities",
        label: t("Change.Qualities"),
        detail: filled.map((entry) => `${entry.name}: ${describeRows(entry.rows, entry.rank)}`).join("; "),
        on: true,
        apply(data, ctx) {
          const qualities = list(data.system.itemmodifier);
          for (const { index, rows } of filled) if (qualities[index]?.system) addRows(ctx, this, data, qualities[index].system, rows);
        },
      });
    }

    // installed attachments
    const present = presentQualities(item);
    for (const [index, attachment] of list(item.system?.itemattachment).entries()) {
      if (!attachment?.name) continue;
      const plan = planAttachment(item, attachment, index, library, present);
      if (plan.change) changes.push(plan.change);
      else if (!plan.source) notes.push(t("Note.NoAttachment", { name: attachment.name }));
      const install = planNamesake(item, attachment, index, library, plan, present);
      if (install) {
        present.add(qualityKey(install.quality));
        changes.push(install);
      }
    }

    // qualities the current version has and the copy does not
    const current = candidates.find(({ data }) => list(data.system?.itemmodifier).length);
    const mine = list(item.system?.itemmodifier);
    const missing = list(current?.data.system?.itemmodifier).filter((quality) => quality?.name && !(isUniqueQuality(quality)
      ? mine.some((entry) => sameText(entry?.system?.description, quality.system?.description))
      : present.has(qualityKey(quality.name)) || mine.some((entry) => qualityKey(entry?.name) === qualityKey(quality.name))));
    const addQualities = (id, qualities, on) => {
      if (!qualities.length) return;
      const prepared = qualities.map((quality) => {
        const copy = clone(quality);
        const rows = liveRows(copy.system?.attributes).length ? newRows(copy.system.attributes) : newRows(library.quality(copy.name, item.type)?.data.system.attributes);
        copy.system = { ...copy.system, attributes: {} };
        return { copy, rows: notByHand(item, rows) };
      });
      changes.push({
        id: `${item._id}|${id}`,
        kind: id,
        label: t(id === "texts" ? "Change.Texts" : "Change.AddQualities"),
        detail: id === "texts"
          ? prepared.map(({ copy }) => String(copy.system.description ?? "").replace(/<[^>]+>/g, " ").trim()).join(" / ")
          : prepared.map(({ copy }) => `${copy.name}${int(copy.system.rank) > 1 ? ` ${copy.system.rank}` : ""}`).join(", "),
        on,
        apply(data, ctx) {
          const target = clone(list(data.system.itemmodifier));
          data.system.itemmodifier = target;
          for (const { copy, rows } of prepared) {
            const entry = clone(copy);
            // two "Unique Mod 1" on one item would be told apart by nothing
            if (isUniqueQuality(entry)) {
              let number = 1;
              while (target.some((other) => other?.name === `Unique Mod ${number}`)) number += 1;
              entry.name = `Unique Mod ${number}`;
            }
            target.push(entry);
            addRows(ctx, this, data, entry.system, rows);
          }
        },
      });
    };
    addQualities("texts", missing.filter(isUniqueQuality), true);
    addQualities("addQualities", missing.filter((quality) => !isUniqueQuality(quality)), false);
  }

  // a weapon whose Brawn was added into its damage by hand
  if (item.type === "weapon" && !item.system?.characteristic?.value) {
    const model = candidates.find(({ data }) => CHARACTERISTICS.includes(data.system?.characteristic?.value));
    const characteristic = model?.data.system.characteristic.value;
    const amount = int(actor.system?.characteristics?.[characteristic]?.value);
    if (characteristic && amount && int(item.system?.damage?.value) - amount === int(model.data.system?.damage?.value)) {
      const label = game.i18n.localize(CONFIG.FFG.characteristics?.[characteristic]?.label ?? characteristic);
      changes.push({
        id: `${item._id}|characteristic`,
        kind: "characteristic",
        label: t("Change.Characteristic", { name: label }),
        detail: t("Detail.Characteristic", { name: label }),
        on: true,
        apply(data) {
          set(data, "system.characteristic.value", characteristic);
        },
      });
    }
  }

  // armour whose soak and defence never reach its wearer
  let armour = false;
  if (item.type === "armour") {
    const soak = int(item.system?.soak?.value);
    const defence = int(item.system?.defence?.value);
    const inherent = inherentArmour(item);
    if ((soak || defence) && !inherent.soak && !inherent.defence) {
      const others = list(actor.items).some((other) => other._id !== item._id && other.type === "armour" && isWorn(other) && int(other.system?.soak?.value));
      armour = true;
      changes.push({
        id: `${item._id}|armour`,
        kind: "armour",
        label: t(isWorn(item) ? "Change.Armour" : "Change.ArmourWear"),
        detail: t("Detail.Armour", { soak, defence }),
        on: isWorn(item) || !others,
        apply(data, ctx) {
          const { effect } = inherentArmour(data);
          const values = { "system.stats.soak.value": soak, "system.stats.defence.melee": defence, "system.stats.defence.ranged": defence };
          if (effect) {
            const target = effectChanges(effect);
            for (const [key, value] of Object.entries(values)) {
              const change = target.find((entry) => entry.key === key);
              if (change) change.value = value;
              else target.push({ key, type: "add", value });
            }
          } else {
            data.effects = list(data.effects);
            const created = newEffect("(inherent)", data.img, Object.keys(values), 0, false);
            for (const change of created.system.changes) change.value = values[change.key];
            data.effects.push(created);
          }
          set(data, "system.equippable.equipped", true);
          set(data, "system.equippable.carried", true);
          ctx.sync(data);
        },
      });
    }
  }

  // installed cybernetics, and other gear that would do something if it were worn
  if (hasEquip(item) && !armour) {
    const cybernetic = isCybernetic(item) || (item.type === "gear" && candidates.some(({ data }) => isCybernetic(data)));
    if (cybernetic && (!isCybernetic(item) || !isWorn(item))) {
      changes.push({
        id: `${item._id}|cybernetic`,
        kind: "cybernetic",
        label: t(isWorn(item) ? "Change.Cybernetic" : "Change.CyberneticInstall"),
        detail: "",
        // Several of one kind are goods, not implants. "Not carried" says nothing: the 2.1.34 migration set
        // it on every piece of gear that was not equipped at the time.
        on: int(item.system?.quantity?.value) <= 1,
        apply(data, ctx) {
          set(data, `flags.${SYSTEM}.config.countsAsCybernetic`, true);
          set(data, "system.equippable.equipped", true);
          set(data, "system.equippable.carried", true);
          ctx.sync(data);
        },
      });
    } else if (!isWorn(item)) {
      // what it would do once the changes above are in
      const planned = clone(item);
      const ctx = newContext(new Set());
      for (const change of changes) if (change.on) change.apply(planned, ctx);
      const reaches = scopesOf(planned).filter((scope) => scope.active).flatMap((scope) => liveRows(scope.holder.attributes))
        .filter(([, attr]) => rowPaths(attr, item.type).length);
      if (reaches.length) {
        changes.push({
          id: `${item._id}|equip`,
          kind: "equip",
          label: t("Change.Equip"),
          detail: describeRows(reaches),
          on: false,
          apply(data, ctx) {
            set(data, "system.equippable.equipped", true);
            set(data, "system.equippable.carried", true);
            ctx.sync(data);
          },
        });
      }
    }
  }

  // modifiers with no effect to carry them, or with one that is switched off
  const broken = brokenRows(item);
  if (broken.length) {
    changes.push({
      id: `${item._id}|repair`,
      kind: "repair",
      label: t("Change.Repair"),
      detail: describeRows(broken),
      on: true,
      apply(data, ctx) {
        ctx.sync(data, broken.map((row) => row.key), true);
      },
    });
  }
  return { changes, notes, source: source?.entry.uuid ?? null, sourceData: source?.data ?? null };
}

/** The modifiers of an item that should reach the actor and do not. */
function brokenRows(item) {
  const effects = new Map(list(item.effects).map((effect) => [effect.name, effect]));
  const worn = hasEquip(item) ? isWorn(item) : true;
  const out = [];
  for (const { holder, active } of scopesOf(item)) {
    for (const [key, attr] of liveRows(holder.attributes)) {
      if (!key.startsWith("attr") || !rowPaths(attr, item.type).length) continue;
      const effect = effects.get(key);
      const off = effect && worn && active && effect.disabled;
      if (!effect || !effectChanges(effect).length || off) out.push({ key, attr });
    }
  }
  return out;
}

/** The change context: what `apply` functions may touch besides the item itself. */
function newContext(skip) {
  const ctx = {
    skip,
    /** new modifier keys, with the change that brought each */
    added: new Map(),
    /** per item id, the effects whose on/off state follows the item again: a set of names, or true for all */
    synced: new Map(),
    /** items whose existing modifiers may get effects (repair) */
    repaired: new Map(),
    sync(item, names = null, repair = false) {
      if (!names) this.synced.set(item._id, true);
      else if (this.synced.get(item._id) !== true) {
        const known = this.synced.get(item._id) ?? new Set();
        for (const name of names) known.add(name);
        this.synced.set(item._id, known);
      }
      if (repair) this.repaired.set(item._id, new Set(names));
    },
  };
  return ctx;
}

/** Give the new modifiers their Active Effects, as the item sheets and drops do. */
function writeEffects(item, ctx) {
  item.effects = list(item.effects);
  const byName = new Map(item.effects.map((effect) => [effect.name, effect]));
  const worn = hasEquip(item) ? isWorn(item) : true;
  const synced = ctx.synced.get(item._id);
  const installed = new Map();
  for (const { holder, rank, active } of scopesOf(item)) {
    for (const [key, attr] of Object.entries(holder.attributes ?? {})) {
      if (!attr || typeof attr !== "object" || typeof attr.mod !== "string") continue;
      installed.set(key, active);
      const fresh = ctx.added.has(key);
      const repair = ctx.repaired.get(item._id)?.has(key);
      if (!key.startsWith("attr") || !(fresh || repair)) continue;
      const paths = rowPaths(attr, item.type);
      if (!paths.length) continue;
      const value = attr.modtype === "Career Skill" ? Boolean(attr.value) : (Number(attr.value) || 0) * rank;
      const effect = byName.get(key);
      if (!effect) {
        const created = newEffect(key, item.img, paths, value, !(worn && active));
        byName.set(key, created);
        item.effects.push(created);
      } else if (!effectChanges(effect).length) {
        effect.system ??= {};
        effect.system.changes = paths.map((path) => ({ key: path, type: "add", value }));
      }
    }
  }
  if (!synced) return;
  for (const effect of item.effects) {
    if (synced !== true && !synced.has(effect.name)) continue;
    effect.disabled = !(worn && (installed.get(effect.name) ?? true));
  }
}

/* -------------------------------------------- */
/*  The numbers on the sheet                    */
/* -------------------------------------------- */

/** An actor that exists only in memory, prepared like a real one. */
function simulate(data) {
  return new CONFIG.Actor.documentClass(clone(data));
}

/**
 * Every number an NPC's sheet shows, by id.
 * @param {Actor} actor  a real, synthetic or simulated one
 * @returns {Map<string, number|string>}
 */
export function snapshot(actor) {
  const numbers = new Map();
  const system = actor.system;
  for (const name of CHARACTERISTICS) numbers.set(`char:${name}`, int(system.characteristics?.[name]?.value));
  for (const [id, path] of ACTOR_NUMBERS) {
    const value = get(actor, path);
    if (value !== undefined && value !== null) numbers.set(`stat:${id}`, int(value));
  }
  for (const [name, skill] of Object.entries(system.skills ?? {})) numbers.set(`skill:${name}`, int(skill?.rank));
  for (const item of actor.items) {
    for (const stat of ITEM_NUMBERS[item.type] ?? []) {
      const value = item.system?.[stat]?.adjusted;
      if (value !== undefined) numbers.set(`item:${item.id}:${stat}`, stat === "range" ? String(value) : int(value));
    }
  }
  return numbers;
}

/** What a number is stored as, how far down it may go, and which stage it is settled in. */
function numberInfo(id, data) {
  const [kind, key, stat] = id.split(":");
  if (kind === "char") return { tier: 1, path: `system.characteristics.${key}.value`, min: 1, target: data };
  if (kind === "item") {
    const item = list(data.items).find((entry) => entry._id === key);
    // weight, price and the like may be stored below 0 to stay what they are; soak -1 on an armour is nonsense
    const min = stat === "crit" ? 1 : ["damage", "soak", "defence"].includes(stat) ? 0 : -Infinity;
    return { tier: 2, path: `system.${stat}.value`, min, target: item, item, stat };
  }
  if (kind === "skill") return { tier: 3, path: `system.skills.${id.slice(6)}.rank`, min: 0, target: data };
  const [, path, min] = ACTOR_NUMBERS.find(([name]) => name === key);
  return { tier: 3, path, min, target: data };
}

/** Whether a modifier moves a weapon's or armour's own figure (an armour counts its wearer's soak and defence too). */
function movesItemStat(attr, stat) {
  const mod = String(attr.mod).toLowerCase();
  if (stat === "crit") return mod === "critical";
  if (stat === "defence") return ["defence", "defence-melee", "defence-ranged"].includes(mod);
  return mod === stat;
}

/** The effect path a number is raised through. */
const numberPath = (id) => (id.startsWith("item:") ? null : numberInfo(id, { items: [] }).path);

export function numberLabel(id, data) {
  const [kind, key, stat] = id.split(":");
  if (kind === "char") return game.i18n.localize(CONFIG.FFG.characteristics?.[key]?.label ?? key);
  if (kind === "skill") {
    const name = id.slice(6);
    return game.i18n.localize(CONFIG.FFG.skills?.[name]?.label ?? data.system?.skills?.[name]?.label ?? name);
  }
  if (kind === "item") return `${list(data.items).find((entry) => entry._id === key)?.name ?? ""}: ${t(`Stat.${stat}`)}`;
  return t(`Stat.${key}`);
}

/** Move a stored value so that what the sheet shows moves by `-difference`. False when it cannot be done. */
function compensate(id, data, before, after) {
  const { path, min, target, item, stat } = numberInfo(id, data);
  if (!target) return false;
  if (stat === "range") {
    const bands = Object.values(CONFIG.FFG.ranges).map((band) => band.value);
    const [from, to, base] = [before, after, get(target, path)].map((value) => bands.indexOf(value));
    const next = base - (to - from);
    if (from < 0 || to < 0 || base < 0 || next < 0 || next >= bands.length) return false;
    set(target, path, bands[next]);
    return true;
  }
  const difference = after - before;
  const stored = int(get(target, path));
  const next = stored - difference;
  if (next < min && next < stored) return false;
  set(target, path, next);
  if (item?.type === "armour" && ["soak", "defence"].includes(stat)) {
    // the armour's own effect holds a copy of these, unless it was left empty on purpose
    const inherent = inherentArmour(item);
    if (inherent[stat]) {
      const paths = stat === "soak" ? ["system.stats.soak.value"] : ["system.stats.defence.melee", "system.stats.defence.ranged"];
      for (const change of effectChanges(inherent.effect)) if (paths.includes(change.key)) change.value = (Number(change.value) || 0) - difference;
    }
  }
  return true;
}

/* -------------------------------------------- */
/*  A plan                                      */
/* -------------------------------------------- */

/**
 * Compare one NPC with the current versions of its items.
 * @param {Actor} actor
 * @param {RefitLibrary} library
 * @returns {object} the plan; `resolve` fills in `result`
 */
export function planActor(actor, library) {
  const data = actor.toObject();
  const plan = {
    id: actor.id, uuid: actor.uuid, name: actor.name, type: actor.type, img: actor.img, data,
    editMode: Boolean(actor.flags?.[SYSTEM]?.config?.enableEditMode),
    items: [],
    /** choices that differ from a change's default, by change id */
    choices: new Map(),
    /** numbers the GM lets move */
    allow: new Set(),
    result: null,
  };
  for (const item of data.items) {
    const { changes, notes, source, sourceData } = planItem(item, data, library);
    if (changes.length || notes.length) plan.items.push({ id: item._id, name: item.name, img: item.img, type: item.type, changes, notes, source, sourceData });
  }
  return plan;
}

export const allChanges = (plan) => plan.items.flatMap((item) => item.changes);
export const isOn = (plan, change) => plan.choices.get(change.id) ?? change.on;

/**
 * Work out what the chosen changes do to the NPC, keeping its numbers.
 * `plan.result`: `data` (the actor as it will be), `before` / `after` (numbers), `numbers` (what is kept or
 * moves, for the window), `dropped` (modifiers and changes left out, with the number they would move) and
 * `failed` (numbers that move for a reason nothing here explains: such a plan is not applied).
 */
export function resolve(plan) {
  const before = (plan.before ??= snapshot(simulate(plan.data)));
  const skip = new Set();
  const off = new Set();
  const dropped = [];
  let outcome;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    outcome = settle(plan, before, skip, off);
    if (!outcome.blocked.length) break;
    let progress = false;
    for (const id of outcome.blocked) {
      const path = numberPath(id);
      const rank = id.startsWith("item:") ? id.split(":") : null;
      const itemsById = new Map(outcome.data.items.map((item) => [item._id, item]));
      let found = false;
      for (const [key, origin] of outcome.ctx.added) {
        const item = itemsById.get(origin.itemId);
        const attr = scopesOf(item).map((scope) => scope.holder.attributes?.[key]).find(Boolean);
        const moves = attr && (rank ? origin.itemId === rank[1] && movesItemStat(attr, rank[2]) : rowPaths(attr, item.type).includes(path));
        if (!moves || skip.has(key)) continue;
        skip.add(key);
        dropped.push({ number: id, item: item.name, text: describeRow(attr) });
        found = true;
      }
      if (!found && !rank) {
        // an item put on (or a modifier switched back on) that was there all along
        for (const entry of plan.items) {
          for (const change of entry.changes) {
            if (!["equip", "cybernetic", "armour", "repair", "install"].includes(change.kind) || !isOn(plan, change) || off.has(change.id)) continue;
            const item = itemsById.get(entry.id);
            const reaches = scopesOf(item).some((scope) => liveRows(scope.holder.attributes).some(([, attr]) => rowPaths(attr, item.type).includes(path)))
              || (change.kind === "armour" && /soak|defence/.test(path));
            if (!reaches) continue;
            off.add(change.id);
            dropped.push({ number: id, item: item.name, text: change.label, change: change.id });
            found = true;
          }
        }
      }
      progress ||= found;
    }
    if (!progress) break;
  }

  const { data, after } = outcome;
  const numbers = [];
  for (const [id, was] of before) {
    const now = after.get(id);
    const from = get(numberInfo(id, plan.data).target, numberInfo(id, plan.data).path);
    const to = get(numberInfo(id, data).target, numberInfo(id, data).path);
    const allowed = plan.allow.has(id);
    if (now === was && String(from) === String(to) && !allowed) continue;
    const entry = { id, label: numberLabel(id, plan.data), before: was, after: now, from, to, allowed };
    const [kind, itemId, stat] = id.split(":");
    if (kind === "item" && now === was && ["damage", "soak", "defence"].includes(stat)) {
      const model = plan.items.find((item) => item.id === itemId)?.sourceData;
      // the copy holds the plain item's figure: what was installed on it may never have been added in
      if (model && int(get(model, `system.${stat}.value`)) === int(from)) entry.standard = true;
    }
    numbers.push(entry);
  }
  const failed = [...before].filter(([id, was]) => after.get(id) !== was && !plan.allow.has(id)).map(([id]) => id);
  plan.result = {
    data, before, after, numbers, dropped, failed, off,
    encumbrance: { before: plan.weight, after: outcome.weight },
    changed: !sameActor(plan.data, data),
  };
  return plan.result;
}

/** Apply the chosen changes to a copy of the data and settle the numbers. */
function settle(plan, before, skip, off) {
  const data = clone(plan.data);
  const ctx = newContext(skip);
  const byId = new Map(data.items.map((item) => [item._id, item]));
  for (const entry of plan.items) {
    const item = byId.get(entry.id);
    for (const change of entry.changes) if (isOn(plan, change) && !off.has(change.id)) change.apply(item, ctx);
    writeEffects(item, ctx);
  }
  const blocked = new Set();
  let after = before;
  let weight = plan.weight;
  for (let pass = 0; pass < 8; pass += 1) {
    const actor = simulate(data);
    after = snapshot(actor);
    weight = { value: int(actor.system.stats?.encumbrance?.value), max: int(actor.system.stats?.encumbrance?.max) };
    const moved = [...before].filter(([id, was]) => after.get(id) !== was && !plan.allow.has(id) && !blocked.has(id));
    if (!moved.length) break;
    const tier = Math.min(...moved.map(([id]) => numberInfo(id, data).tier));
    for (const [id, was] of moved) {
      if (numberInfo(id, data).tier === tier && !compensate(id, data, was, after.get(id))) blocked.add(id);
    }
  }
  return { data, ctx, after, weight, blocked: [...blocked] };
}

/** Plan and settle one NPC. */
export function planAndResolve(actor, library) {
  const plan = planActor(actor, library);
  if (plan.editMode || !allChanges(plan).length) return plan;
  const simulated = simulate(plan.data);
  plan.before = snapshot(simulated);
  plan.weight = { value: int(simulated.system.stats?.encumbrance?.value), max: int(simulated.system.stats?.encumbrance?.max) };
  resolve(plan);
  return plan;
}

/** The NPCs of the Actors directory. */
export const npcs = () => game.actors.filter((actor) => NPC_TYPES.includes(actor.type));

/**
 * Plan every NPC, letting the interface breathe in between.
 * @returns {Promise<object[]>} the plans with at least one change to offer, or in edit mode
 */
export async function scan(library, onProgress) {
  const actors = npcs();
  const plans = [];
  let last = performance.now();
  for (const [index, actor] of actors.entries()) {
    try {
      const plan = planAndResolve(actor, library);
      if (allChanges(plan).length) plans.push(plan);
    } catch (err) {
      CONFIG.logger?.error?.(`NPC refit: could not compare ${actor.name}`, err);
      plans.push({ id: actor.id, uuid: actor.uuid, name: actor.name, type: actor.type, items: [], choices: new Map(), allow: new Set(), error: err.message ?? String(err) });
    }
    if (performance.now() - last > 60) {
      onProgress?.({ done: index + 1, total: actors.length });
      await pause();
      last = performance.now();
    }
  }
  return plans.sort((a, b) => a.name.localeCompare(b.name));
}

/* -------------------------------------------- */
/*  Writing                                     */
/* -------------------------------------------- */

/** Item paths a refit may change, besides modifiers, qualities, attachments and effects. */
const ITEM_PATHS = [
  ...new Set(Object.values(ITEM_NUMBERS).flat()),
].map((stat) => `system.${stat}.value`).concat("system.characteristic.value", "system.equippable.equipped", "system.equippable.carried", `flags.${SYSTEM}.config.countsAsCybernetic`);
const ITEM_LISTS = ["itemmodifier", "itemattachment"];

const effectState = (effect) => ({ disabled: Boolean(effect.disabled), changes: effectChanges(effect).map((change) => ({ ...change })) });

/** What differs between an item as stored and as planned. */
function itemDifference(old, next) {
  const difference = { paths: {}, lists: {}, keys: [], created: [], updated: {} };
  for (const path of ITEM_PATHS) if (!same(get(old, path), get(next, path))) difference.paths[path] = [get(old, path) ?? null, get(next, path) ?? null];
  for (const name of ITEM_LISTS) if (!same(old.system?.[name], next.system?.[name])) difference.lists[name] = old.system?.[name] ?? [];
  difference.keys = Object.keys(next.system?.attributes ?? {}).filter((key) => !(key in (old.system?.attributes ?? {})));
  const effects = new Map(list(old.effects).map((effect) => [effect._id, effect]));
  for (const effect of list(next.effects)) {
    const stored = effects.get(effect._id);
    if (!stored) difference.created.push(effect._id);
    else if (!same(effectState(stored), effectState(effect))) difference.updated[effect._id] = effectState(stored);
  }
  const empty = !Object.keys(difference.paths).length && !Object.keys(difference.lists).length && !difference.keys.length && !difference.created.length && !Object.keys(difference.updated).length;
  return empty ? null : difference;
}

function actorDifference(old, next) {
  const paths = {};
  const watched = [
    ...CHARACTERISTICS.map((name) => `system.characteristics.${name}.value`),
    ...ACTOR_NUMBERS.map(([, path]) => path),
    ...Object.keys(next.system?.skills ?? {}).map((name) => `system.skills.${name}.rank`),
  ];
  for (const path of watched) if (!same(get(old, path), get(next, path))) paths[path] = [get(old, path) ?? null, get(next, path) ?? null];
  return paths;
}

function sameActor(old, next) {
  if (Object.keys(actorDifference(old, next)).length) return false;
  const items = new Map(old.items.map((item) => [item._id, item]));
  return next.items.every((item) => !itemDifference(items.get(item._id), item));
}

/** The numbers that are not what they should be: `[id, expected, found]`. */
function mismatches(expected, found) {
  return [...expected].filter(([id, value]) => found.has(id) && found.get(id) !== value).map(([id, value]) => [id, value, found.get(id)]);
}

/** Tokens of an NPC that keep data of their own. */
function tokensOf(actor) {
  return game.scenes.contents.flatMap((scene) => scene.tokens.filter((token) => !token.actorLink && token.actorId === actor.id && token.actor));
}
const tokenSnapshots = (actor) => tokensOf(actor).map((token) => ({ token, before: snapshot(token.actor) }));

/**
 * A token on the map can hold its own soak, or its own copy of an item. Those do not follow the NPC, so what
 * they show is measured before and after, and set right on the token.
 * @returns {Promise<number>} tokens still off
 */
async function levelTokens(tokens, before, after) {
  let off = 0;
  for (const { token, before: own } of tokens) {
    const actor = token.actor;
    for (let pass = 0; pass < 4; pass += 1) {
      const expected = new Map([...own].map(([id, value]) => [id, typeof value === "number" && after.has(id) ? value + (after.get(id) - (before.get(id) ?? 0)) : (after.get(id) !== before.get(id) ? after.get(id) : value)]));
      const wrong = mismatches(expected, snapshot(actor));
      if (!wrong.length) break;
      if (pass === 3) {
        off += 1;
        break;
      }
      const data = actor.toObject();
      const tier = Math.min(...wrong.map(([id]) => numberInfo(id, data).tier));
      const updates = {};
      const items = new Map();
      for (const [id, want, found] of wrong) {
        const { tier: own_, path, target, item } = numberInfo(id, data);
        if (own_ !== tier || !target || !compensate(id, data, want, found)) continue;
        if (item) items.set(item._id, { ...(items.get(item._id) ?? { _id: item._id }), [path]: get(target, path) });
        else updates[path] = get(target, path);
      }
      if (items.size) await actor.updateEmbeddedDocuments("Item", [...items.values()], writing());
      if (Object.keys(updates).length) await actor.update(updates, writing());
      if (!items.size && !Object.keys(updates).length) {
        off += 1;
        break;
      }
    }
  }
  return off;
}

/** The runs an NPC can undo, newest last. */
export function records(actor) {
  try {
    const stored = JSON.parse(actor?.flags?.[SYSTEM]?.[REFIT_FLAG] ?? "[]");
    return Array.isArray(stored) ? stored : [];
  } catch (err) {
    return [];
  }
}

/** Write a planned actor over the live one. */
async function write(actor, old, next, record) {
  const items = [];
  for (const item of next.items) {
    const difference = record.items[item._id];
    if (!difference) continue;
    const update = { _id: item._id };
    for (const path of Object.keys(difference.paths)) set(update, path, get(item, path));
    for (const name of Object.keys(difference.lists)) set(update, `system.${name}`, item.system[name]);
    for (const key of difference.keys) set(update, `system.attributes.${key}`, item.system.attributes[key]);
    if (Object.keys(update).length > 1) items.push(update);
  }
  if (items.length) await actor.updateEmbeddedDocuments("Item", items, writing());
  for (const [id, difference] of Object.entries(record.items)) {
    const planned = new Map(next.items.find((item) => item._id === id).effects.map((effect) => [effect._id, effect]));
    const item = actor.items.get(id);
    if (difference.created.length) {
      await item.createEmbeddedDocuments("ActiveEffect", difference.created.map((key) => planned.get(key)), writing({ keepId: true }));
    }
    const updated = Object.keys(difference.updated);
    if (updated.length) {
      await item.updateEmbeddedDocuments("ActiveEffect", updated.map((key) => ({ _id: key, disabled: Boolean(planned.get(key).disabled), system: { changes: effectChanges(planned.get(key)) } })), writing());
    }
  }
  const update = {};
  for (const [path, [, to]] of Object.entries(record.actor)) update[path] = to;
  update[`flags.${SYSTEM}.${REFIT_FLAG}`] = JSON.stringify([...records(actor), record].slice(-RECORDS));
  await actor.update(update, writing());
}

/**
 * Take one recorded run back. Numbers go back by what was added, so a change made since then stays.
 * `exact` is for a run that broke off: some of its numbers were never written, so the old ones are put back as they were.
 */
async function revert(actor, record, { exact = false } = {}) {
  const back = (current, [from, to]) => {
    if (exact) return from;
    if (typeof from === "number" && typeof to === "number") return int(current) - (to - from);
    return same(current ?? null, to) ? from : current;
  };
  const items = [];
  for (const [id, difference] of Object.entries(record.items)) {
    const item = actor.items.get(id);
    if (!item) continue;
    const effects = [...difference.created.filter((key) => item.effects.has(key))];
    if (effects.length) await item.deleteEmbeddedDocuments("ActiveEffect", effects, writing());
    const updated = Object.entries(difference.updated).filter(([key]) => item.effects.has(key));
    if (updated.length) await item.updateEmbeddedDocuments("ActiveEffect", updated.map(([key, state]) => ({ _id: key, disabled: state.disabled, system: { changes: state.changes } })), writing());
    const source = item._source;
    const update = { _id: id };
    for (const [path, pair] of Object.entries(difference.paths)) {
      const value = back(get(source, path), pair);
      if (value !== null) set(update, path, value);
      else if (path.startsWith("flags.") || path.startsWith("system.equippable")) set(update, path, false);
    }
    for (const [name, value] of Object.entries(difference.lists)) set(update, `system.${name}`, value);
    if (difference.keys.length) {
      set(update, "system.attributes", {});
      for (const key of difference.keys) if (key in (source.system.attributes ?? {})) markDeleted(update.system.attributes, key);
    }
    items.push(update);
  }
  if (items.length) await actor.updateEmbeddedDocuments("Item", items, writing());
  const update = {};
  for (const [path, pair] of Object.entries(record.actor)) {
    const value = back(get(actor._source, path), pair);
    if (value !== null) update[path] = value;
  }
  const left = records(actor).filter((entry) => entry.at !== record.at);
  if (left.length) update[`flags.${SYSTEM}.${REFIT_FLAG}`] = JSON.stringify(left);
  else markDeleted(update, `flags.${SYSTEM}.${REFIT_FLAG}`);
  await actor.update(update, writing());
}

/**
 * Apply an NPC's plan. It is worked out again from the live data first, with the same choices.
 * @returns {Promise<{status: "done"|"nothing"|"failed", reason?: string, tokens?: number, plan: object}>}
 */
export async function applyPlan(plan, library) {
  const actor = game.actors.get(plan.id);
  if (!actor) return { status: "failed", reason: t("Error.Gone"), plan };
  const fresh = planActor(actor, library);
  if (fresh.editMode) return { status: "failed", reason: t("Error.EditMode"), plan: fresh };
  for (const change of allChanges(fresh)) if (plan.choices.has(change.id)) fresh.choices.set(change.id, plan.choices.get(change.id));
  fresh.allow = new Set(plan.allow);
  const result = resolve(fresh);
  const describe = (id) => numberLabel(id, fresh.data);
  if (result.failed.length) return { status: "failed", reason: t("Error.CannotKeep", { numbers: result.failed.map(describe).join(", ") }), plan: fresh };
  if (!result.changed) return { status: "nothing", plan: fresh };
  const live = snapshot(actor);
  const unlike = mismatches(result.before, live);
  if (unlike.length) return { status: "failed", reason: t("Error.ReadsDifferently", { numbers: unlike.map(([id]) => describe(id)).join(", ") }), plan: fresh };

  const record = { at: Date.now(), items: {}, actor: actorDifference(fresh.data, result.data) };
  const stored = new Map(fresh.data.items.map((item) => [item._id, item]));
  for (const item of result.data.items) {
    const difference = itemDifference(stored.get(item._id), item);
    if (difference) record.items[item._id] = difference;
  }
  const tokens = tokenSnapshots(actor);
  let reason = null;
  try {
    await write(actor, fresh.data, result.data, record);
    const wrong = mismatches(result.after, snapshot(actor));
    if (wrong.length) reason = wrong.map(([id, want, found]) => `${describe(id)} ${found} (${want})`).join(", ");
  } catch (err) {
    CONFIG.logger?.error?.(`NPC refit: could not update ${actor.name}`, err);
    reason = err.message ?? String(err);
  }
  if (reason) {
    try {
      await revert(actor, record, { exact: true });
    } catch (err) {
      CONFIG.logger?.error?.(`NPC refit: could not put ${actor.name} back`, err);
      return { status: "failed", reason: t("Error.NotPutBack", { reason }), plan: fresh };
    }
    return { status: "failed", reason: t("Error.PutBack", { reason }), plan: fresh };
  }
  const off = await levelTokens(tokens, live, snapshot(actor));
  return { status: "done", tokens: off, plan: fresh };
}

/** Undo the last run on an NPC. */
export async function undoLast(actor) {
  const record = records(actor).at(-1);
  if (!record) return false;
  const tokens = tokenSnapshots(actor);
  const before = snapshot(actor);
  await revert(actor, record);
  await levelTokens(tokens, before, snapshot(actor));
  return true;
}
