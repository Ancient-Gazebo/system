/**
 * Which of an item's attachments work for whoever holds it.
 *
 * Clerisseau Ingenuity (helpers/ingenuity.js) adds up to two hard points to an item, and "if used by
 * another person, attachments added by these extra hard points immediately stop functioning". Nothing
 * marks an attachment as sitting on an extra hard point: attachments fill the item's own hard points in
 * the order they were installed, and one that does not fit in those any more is on an extra one. Whether
 * the holder is the maker is read from the item's parent each time, so handing the item over and back
 * needs no bookkeeping, and the stored list is never changed (item sheets write it back on save).
 *
 * Anything that reads what attachments DO goes through `workingAttachments`; code that edits the list,
 * or counts its hard points, reads `system.itemattachment` itself. Imports only plain data: item preparation uses it.
 *
 * A modification for the weapon an attachment carries (helpers/built-in-weapons.js) is not the host's: left out too.
 */
import { isBuiltInOption } from "../config/ffg-built-in-weapons.js";

export const INGENUITY_FLAG = "ingenuity";

const int = (value) => Math.trunc(Number(value)) || 0;

/** @returns {{count: number, maker: ?string, name: string}} the extra hard points an item has, and whose they are */
export function ingenuityOf(item) {
  const state = item?.flags?.starwarsffg?.[INGENUITY_FLAG];
  return { count: Math.max(0, int(state?.count)), maker: state?.maker ?? null, name: state?.name ?? "" };
}

/** @returns {boolean} whether the item's holder is the one who added its extra hard points (or nobody holds it) */
export function heldByMaker(item) {
  const actor = item?.parent;
  if (actor?.documentName !== "Actor") return true;
  const { maker, name } = ingenuityOf(item);
  if (!maker || actor.id === maker) return true;
  // the maker's actor was imported again under a new id
  return !game.actors?.get(maker) && Boolean(name) && actor.name === name;
}

/** Hard points that qualities and attachments add on top of the item's own. */
function grantedHardPoints(entry) {
  const rank = entry?.system?.rank;
  const times = rank === null || rank === undefined || rank === "" ? 1 : Number(rank) || 0;
  let total = 0;
  for (const attr of Object.values(entry?.system?.attributes ?? {})) {
    if (attr?.mod === "hardpoints") total += int(attr.value) * times;
  }
  return total;
}

/**
 * @param {Item} item
 * @param {object[]} [attachments]  the item's whole attachment list, when the caller has a copy of it
 * @returns {object[]} the attachments that do nothing for the item's holder
 */
export function idleAttachments(item, attachments = item?.system?.itemattachment) {
  const { count } = ingenuityOf(item);
  if (!count || !Array.isArray(attachments) || !attachments.length || heldByMaker(item)) return [];
  let room = int(item.system?.hardpoints?.value) - count;
  for (const quality of item.system?.itemmodifier ?? []) room += grantedHardPoints(quality);
  for (const attachment of attachments) {
    room += grantedHardPoints(attachment);
    for (const mod of attachment?.system?.itemmodifier ?? []) if (mod?.system?.active) room += grantedHardPoints(mod);
  }
  const idle = [];
  for (const attachment of attachments) {
    const cost = Math.max(0, int(attachment?.system?.hardpoints?.value));
    if (cost > 0 && cost > room) idle.push(attachment);
    room -= cost;
  }
  return idle;
}

const hasBuiltInOption = (attachment) =>
  Array.isArray(attachment?.system?.itemmodifier) && attachment.system.itemmodifier.some((mod) => isBuiltInOption(attachment, mod));

/**
 * The attachments that work for the item's holder: all of them, unless the item carries someone else's
 * extra hard points.
 * @param {Item|object} item
 * @param {object[]} [attachments]  the item's whole attachment list, when the caller has a copy of it
 * @returns {object[]}
 */
export function workingAttachments(item, attachments = item?.system?.itemattachment) {
  if (!Array.isArray(attachments)) return [];
  const idle = idleAttachments(item, attachments);
  const working = idle.length ? attachments.filter((attachment) => !idle.includes(attachment)) : attachments;
  if (!working.some(hasBuiltInOption)) return working;
  return working.map((attachment) => (hasBuiltInOption(attachment)
    ? { ...attachment, system: { ...attachment.system, itemmodifier: attachment.system.itemmodifier.filter((mod) => !isBuiltInOption(attachment, mod)) } }
    : attachment));
}

/** @returns {boolean} whether an item's Active Effect belongs to one of its idle attachments */
export function isIdleAttachmentEffect(effect) {
  const item = effect?.parent;
  if (!ingenuityOf(item).count) return false;
  const idle = idleAttachments(item);
  if (!idle.length) return false;
  const carries = (entry) =>
    entry?.system?.attributes?.[effect.name] !== undefined ||
    (entry?.system?.itemmodifier ?? []).some((mod) => mod?.system?.attributes?.[effect.name] !== undefined);
  return idle.some(carries) && !workingAttachments(item).some(carries);
}
