/**
 * Which weapons and rounds are Anti-Vehicle (house rule: a vehicle takes their damage divided by 10, rounded up, as
 * vehicle-scale damage; helpers/apply-damage.js). On its own, importing nothing, so special ammo can ask as well.
 */

/** A weapon that counts as Anti-Vehicle without its Sheet Option being touched: a Missile Tube (a jetpack's too), or a name that says so. */
export function antiVehicleByName(name) {
  return /\bmissile tube\b|\banti-vehicle\b/i.test(String(name ?? ""));
}

const marked = (item) => Boolean(item?.flags?.starwarsffg?.config?.antiVehicle ?? antiVehicleByName(item?.name));

/** An Anti-Vehicle personal weapon: its Sheet Option, else its name. */
export function isAntiVehicle(itemData) {
  return itemData?.type === "weapon" && marked(itemData);
}

/** Ammo that makes the personal weapon firing it Anti-Vehicle for that attack (integrations/special-ammo.js). */
export function isAntiVehicleRound(ammo) {
  return ["weapon", "gear"].includes(ammo?.type) && marked(ammo);
}
