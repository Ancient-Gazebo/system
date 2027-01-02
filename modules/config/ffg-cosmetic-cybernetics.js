/**
 * Cybernetics that are mostly cosmetic (the table's ruling, 2027-01-01): no rule counts them as one. They take no room in
 * the cybernetics cap, Ion and Force powers pass them by, and no talent counts them. Rules ask {@link countsAsCybernetic};
 * the item's "Counts as a Cybernetic" option alone only says that it works once it is installed.
 */
const NAMES = new Set([
  "balancetail",
  "catclaws",
  "chameleonskin",
  "folliclecontrol",
  "genosculptedbody",
  "genosculptedphysique", // the same item in the data sets
  "nighteyes",
  "toothbuds",
]);

/** Their OggDude keys, for a copy that was given another name. */
const KEYS = new Set(["BALANCETAIL", "CATCLAWS", "CHAMELEON", "FOLLICLECONTROL", "GENOPHYSIQUE", "NIGHTEYES", "TOOTHBUDS"]);

/**
 * Whether this is one of the cosmetic ones (`game.ffg.isCosmeticCybernetic`, for the Crafting Wizard). A crafted cybernetic
 * says so itself (`flags.starwarsffg.cosmeticCybernetic`, true or false): its crafter may have given it any name.
 * @returns {boolean}
 */
export function isCosmeticCybernetic(item) {
  const own = item?.flags?.starwarsffg?.cosmeticCybernetic;
  if (typeof own === "boolean") return own;
  if (NAMES.has(String(item?.name ?? "").toLowerCase().replace(/[^a-z]/g, ""))) return true;
  return item?.type === "gear" && KEYS.has(item.flags?.starwarsffg?.ffgimportid);
}

/** @returns {boolean} whether the rules take the item for a cybernetic: flagged as one, and not merely cosmetic */
export function countsAsCybernetic(item) {
  return Boolean(item?.flags?.starwarsffg?.config?.countsAsCybernetic) && !isCosmeticCybernetic(item);
}
