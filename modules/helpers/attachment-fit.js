/**
 * Which weapons, armour and ships an attachment is made for. The OggDude importer puts the data set's limits on the
 * attachment (`flags.starwarsffg.fits`); copies from before have only the item categories, which are among their tags.
 *
 *   categories, types, items   any one of them is enough (an item is named by its OggDude key)
 *   skills                     the skill the weapon is used with
 *   min / max                  silhouette, encumbrance, soak, defense and cargo
 *
 * An item the data set does not know (no categories of its own) is never refused. Whoever installs one that does not
 * fit is asked, not stopped: the GM may allow anything.
 */
import { escapeHTML } from "./html.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { shownStat } from "./shown-stat.js";

const asList = (entry) => (Array.isArray(entry) ? entry : entry === undefined || entry === null ? [] : [entry]);
const lower = (value) => String(value ?? "").trim().toLowerCase();
const squash = (value) => lower(value).replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.AttachmentFit.${key}`, data) : game.i18n.localize(`SWFFG.AttachmentFit.${key}`));

/** Tags that say what kind of document something is, not what it fits. */
const KIND_TAGS = ["itemattachment", "shipattachment", "weapon", "armor", "armour", "gear", "vehicle", "mount", "all", "shipweapon"];
const NUMBERS = { Size: "silhouette", Enc: "encumbrance", Soak: "soak", Defense: "defense", EncumCap: "cargo" };

/**
 * The limits of a data set's attachment, for its flag.
 * @param {object} item        the raw entry
 * @param {Function} skillKey  the active skill list's key for a data set's skill
 * @returns {?object} null when it fits anything
 */
export function readLimits(item, skillKey) {
  const texts = (value) => asList(value).filter((entry) => typeof entry === "string" && entry);
  const limits = {
    categories: texts(item?.CategoryLimit?.Category).map(lower),
    types: texts(item?.TypeLimit?.Type).map(lower),
    items: texts(item?.ItemLimit?.Key),
    skills: texts(item?.SkillLimit?.Skill ?? item?.SkillLimit?.Key ?? item?.SkillLimit?.SkillKey).map(skillKey).filter(Boolean),
    min: {},
    max: {},
  };
  for (const [suffix, name] of Object.entries(NUMBERS)) {
    // a ship's own encumbrance is what it can carry
    const stat = name === "encumbrance" && lower(asList(item?.Type)[0]) === "vehicle" ? "cargo" : name;
    for (const side of ["Min", "Max"]) {
      const value = parseInt(item?.[`${side}${suffix}`], 10);
      if (Number.isFinite(value)) limits[side.toLowerCase()][stat] = value;
    }
  }
  const any = limits.categories.length || limits.types.length || limits.items.length || limits.skills.length || Object.keys(limits.min).length || Object.keys(limits.max).length;
  return any ? limits : null;
}

export default class AttachmentFit {
  static limits(attachment) {
    const stored = attachment?.flags?.starwarsffg?.fits;
    if (stored) return stored;
    const tags = asList(attachment?.system?.metadata?.tags).map(lower).filter((tag) => tag && !KIND_TAGS.includes(tag));
    return tags.length ? { categories: tags, types: [], items: [], skills: [], min: {}, max: {} } : null;
  }

  static _number(target, stat) {
    const system = target.system ?? {};
    switch (stat) {
      case "silhouette":
        return Number(system.stats?.silhouette?.value) || 0;
      case "cargo":
        return Number(system.stats?.encumbrance?.max) || 0;
      case "encumbrance":
        return Number(shownStat(system.encumbrance)) || 0;
      case "soak":
        return Number(shownStat(system.soak)) || 0;
      case "defense":
        return Number(shownStat(system.defence)) || 0;
      default:
        return 0;
    }
  }

  /**
   * Why an attachment does not go on something.
   * @param {Item|Actor} target       a weapon, armour, gear or vehicle
   * @param {Item|object} attachment
   * @returns {?string} null when it fits, or when nothing says
   */
  static problem(target, attachment) {
    const limits = this.limits(attachment);
    if (!limits) return null;
    const reasons = [];
    const known = asList(target?.system?.metadata?.tags).map(lower).filter((tag) => tag && !KIND_TAGS.includes(tag));
    const kinds = [...asList(limits.categories), ...asList(limits.types)];
    if ((kinds.length || asList(limits.items).length) && known.length) {
      const importKey = target.flags?.starwarsffg?.ffgimportid;
      const fits = kinds.some((kind) => known.includes(kind)) || asList(limits.items).includes(importKey);
      if (!fits) reasons.push(kinds.length ? t("Kind", { kinds: kinds.join(", ") }) : t("Items"));
    }
    if (asList(limits.skills).length && target?.system?.skill?.value) {
      const skill = squash(target.system.skill.value);
      if (!limits.skills.some((entry) => squash(entry) === skill)) {
        reasons.push(t("Skill", { skills: limits.skills.map((entry) => game.i18n.localize(CONFIG.FFG.skills?.[entry]?.label ?? entry)).join(", ") }));
      }
    }
    for (const [side, worse] of [["min", (value, limit) => value < limit], ["max", (value, limit) => value > limit]]) {
      for (const [stat, limit] of Object.entries(limits[side] ?? {})) {
        const value = this._number(target, stat);
        if (worse(value, limit)) reasons.push(t(side === "min" ? "AtLeast" : "AtMost", { stat: t(`Stat.${stat}`), limit, value }));
      }
    }
    return reasons.length ? reasons.join(" ") : null;
  }

  /** @returns {Promise<boolean>} whether to install it: true when it fits, else what the user answers */
  static async allow(target, attachment) {
    const problem = this.problem(target, attachment);
    if (!problem) return true;
    const answer = await DialogV2.confirm({
      window: { title: t("Title") },
      content: `<p>${escapeHTML(t("Question", { attachment: attachment.name, target: target.name }))}</p><p class="notes">${escapeHTML(problem)}</p>`,
      yes: { label: t("Install") },
      no: { label: game.i18n.localize("SWFFG.Cancel") },
      rejectClose: false,
    });
    return answer === true;
  }

  /** A ship's attachments are items of the vehicle: said once one lands, not asked. */
  static register() {
    Hooks.on("createItem", (item, _options, userId) => {
      if (userId !== game.user.id || item.type !== "shipattachment" || item.actor?.type !== "vehicle") return;
      const problem = this.problem(item.actor, item);
      if (problem) ui.notifications.warn(`${t("Misfit", { attachment: item.name, target: item.actor.name })} ${problem}`);
    });
  }
}
