/**
 * The rounds a weapon tracks (the sheet option Enable Ammo), for personal and ship weapons alike.
 *
 * A personal weapon keeps them in `system.ammo`. The ship weapon DataModel has no such field, and a path the
 * model does not declare is pruned on the next save, so a ship weapon keeps them in `flags.starwarsffg.ammo`
 * as `{max, value}`. Go through this helper rather than reading `system.ammo`, so both kinds work.
 */
export default class WeaponAmmo {
  static TYPES = ["weapon", "shipweapon"];

  /** @returns {boolean} whether this weapon counts its rounds */
  static tracks(item) {
    return this.TYPES.includes(item?.type) && Boolean(item.flags?.starwarsffg?.config?.enableAmmo);
  }

  /** @returns {{max: number, value: number}} the rounds a weapon has */
  static of(item) {
    const stored = item?.type === "shipweapon" ? item.flags?.starwarsffg?.ammo : item?.system?.ammo;
    return { max: Number(stored?.max) || 0, value: Number(stored?.value) || 0 };
  }

  /** @returns {boolean} whether a weapon that counts its rounds has none left */
  static isEmpty(item) {
    return this.tracks(item) && this.of(item).value <= 0;
  }

  /** @returns {string} where a weapon keeps the rounds left */
  static path(item) {
    return item.type === "shipweapon" ? "flags.starwarsffg.ammo.value" : "system.ammo.value";
  }

  /** Set the rounds left (never below zero). */
  static async set(item, value) {
    return item.update({ [this.path(item)]: Math.max(0, Number(value) || 0) });
  }

  /** Take one round off, if the weapon counts them. */
  static async spend(item) {
    if (!this.tracks(item)) return;
    return this.set(item, this.of(item).value - 1);
  }
}
