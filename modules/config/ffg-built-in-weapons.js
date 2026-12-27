/**
 * The weapons OggDude's attachments carry (`<WeaponModifiers>` in ItemAttachments.xml), by the attachment's name, for
 * copies made before the importer kept them on the attachment itself (`flags.starwarsffg.builtInWeapon`, which wins).
 * The two launchers whose profile is only text ("can fire grenades") are written out here.
 *
 * `brawn`: `damage` is added to Brawn. `qualities`: [name, rank]. `ammo`: the ammo types a launcher fires
 * (integrations/special-ammo.js). `options`: names of the attachment's modifications that change this weapon and not
 * the one it is fitted to. No imports: item preparation reads this (helpers/working-attachments.js).
 */
export const BUILT_IN_WEAPONS = {
  "Under-Barrel Grenade Launcher": { skill: "Ranged: Heavy", damage: 0, crit: 0, range: "Medium", qualities: [["Limited Ammo", 1]], ammo: ["grenade"], options: ["Limited Ammo"] },
  "Under-Barrel Micro-Rocket Rack": { name: "Micro-Rocket Rack", skill: "Ranged: Heavy", damage: 0, crit: 0, range: "Short", qualities: [["Limited Ammo", 1]], ammo: ["microRocket"], options: ["Limited Ammo", "Remove Setback +1"] },
  "Micro-Rocket Armor Mounting": { name: "Micro-Rocket Launcher", skill: "Ranged: Heavy", damage: 0, crit: 0, range: "Short", qualities: [["Limited Ammo", 1]], ammo: ["microRocket"], options: ["Limited Ammo", "Remove Setback +1"] },
  "Under-Barrel Flame Projector": { name: "Flame Projector", skill: "Ranged: Heavy", damage: 10, crit: 2, range: "Short", qualities: [["Burn", 5], ["Blast", 2]] },
  "Underslung Scattergun": { name: "Scattergun", skill: "Ranged: Heavy", damage: 6, crit: 5, range: "Short", qualities: [["Blast", 5], ["Knockdown", 1], ["Limited Ammo", 1]], options: ["Limited Ammo"] },
  "Secondary Ion Blaster": { skill: "Ranged: Heavy", damage: 10, crit: 5, range: "Short", qualities: [["Disorient", 5], ["Ion", 1]], options: ["Damage +1"] },
  "Stun Blaster Attachment": { name: "Stun Blaster", skill: "Ranged: Light", damage: 5, crit: 0, range: "Short", qualities: [["Stun Damage", 1], ["Unwieldy", 2]], options: ["Damage +1"] },
  "Pistol Hilt": { name: "Built-In Blaster Pistol", skill: "Ranged: Light", damage: 6, crit: 3, range: "Short", qualities: [["Stun Damage", 1]] },
  "Dart Gun": { skill: "Ranged: Light", damage: 2, crit: 5, range: "Short", qualities: [["Limited Ammo", 1], ["Pierce", 1]] },
  "Vibro-Bayonet": { skill: "Melee", brawn: true, damage: 1, crit: 2, range: "Engaged", qualities: [["Inaccurate", 1], ["Pierce", 2], ["Vicious", 1]], options: ["Damage +1"] },
  "Bayonet": { skill: "Melee", brawn: true, damage: 1, crit: 3, range: "Engaged" },
  "Boot Blade": { name: "Retractable Boot Blade", skill: "Melee", brawn: true, damage: 1, crit: 3, range: "Engaged" },
  "Retractable Wrist Blades": { name: "Wrist Blade", skill: "Melee", brawn: true, damage: 1, crit: 3, range: "Engaged", qualities: [["Pierce", 1]] },
  "Retractable Garrote": { skill: "Brawl", brawn: true, damage: 0, crit: 0, range: "Engaged", qualities: [["Stun Setting", 1]] },
  "Reinforced Gauntlets": { skill: "Melee", brawn: true, damage: 1, crit: 4, range: "Engaged", qualities: [["Disorient", 3]] },
  "Whipcord Thrower": { skill: "Melee", brawn: true, damage: 1, crit: 5, range: "Short", qualities: [["Ensnare", 2]] },
  "Personal Vibrosaw": { name: "Vibrosaw", skill: "Melee", brawn: true, damage: 4, crit: 2, range: "Engaged", qualities: [["Cumbersome", 4], ["Pierce", 2], ["Sunder", 1], ["Unwieldy", 4], ["Vicious", 2]] },
};

/** The attachment entry on a built-in weapon that holds its installed modifications (helpers/built-in-weapons.js). */
export const OPTIONS_ID = "builtInOptions00";

const key = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const BY_KEY = new Map(Object.entries(BUILT_IN_WEAPONS).map(([name, profile]) => [key(name), { name, ...profile }]));

/** The table's profile for an attachment's name, or null. */
export function builtInProfile(name) {
  return BY_KEY.get(key(name)) ?? null;
}

/** @returns {boolean} whether a modification changes the attachment's built-in weapon rather than the item it is on */
export function isBuiltInOption(attachment, mod) {
  // on the built-in weapon itself they do their work
  if (attachment?._id === OPTIONS_ID) return false;
  if (mod?.flags?.starwarsffg?.forBuiltIn) return true;
  const options = builtInProfile(attachment?.name)?.options;
  return Boolean(options?.length) && options.some((name) => key(name) === key(mod?.name));
}
