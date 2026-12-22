/**
 * The characters' unique abilities (the T1 / T2 / Flaw entries of the Abilities panel) that the system
 * automates by name. They are ability ITEMS, which `talentRanks` does not see, so they are looked up
 * here; a talent of the same name counts too. Names compare without accents, capitals, punctuation or a
 * trailing "(...)", so "Clerisseau Ingenuity" is found however it was typed.
 *
 * Used by helpers/shared-memories.js, helpers/voice-in-my-head.js, helpers/ingenuity.js and, through
 * `game.ffg.hasUniqueAbility`, by the Crafting Wizard.
 */
const bare = (name) =>
  String(name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

/**
 * @param {?Actor} actor
 * @param {...string} names  the names the ability goes by
 * @returns {boolean} whether the actor has an ability (or talent) of one of these names
 */
export function hasAbility(actor, ...names) {
  if (!actor) return false;
  const wanted = names.map(bare).filter(Boolean);
  const fits = (name) => wanted.includes(bare(name));
  if ((actor.items ?? []).some((item) => ["ability", "talent"].includes(item.type) && fits(item.name))) return true;
  return (actor.talentList ?? []).some((talent) => fits(talent?.name));
}
