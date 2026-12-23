/**
 * Use a weapon as gear, and back.
 *
 * Explosives (a grenade, a missile, a mine) are weapons in their own right and ammunition for a launcher.
 * Crafted or bought, they arrive as weapons, which is what lets them be thrown and carry attachments. A
 * table that would rather keep them as gear (as a launcher's ammo, a stack of rounds) switches one from its
 * sheet's header menu. The item keeps its id, so a launcher that has it loaded as Special Ammo still does,
 * and its flags, qualities, attachments, quantity, price and description.
 *
 * What only a weapon has (damage, Critical, range, skill, hard points, ...) is kept on the gear as
 * `flags.starwarsffg.weaponProfile`, so Use as Weapon puts it back, and so Special Ammo
 * (integrations/special-ammo.js) still fires the gear with the weapon's damage and Critical.
 *
 * The item's per-modifier Active Effects are rebuilt for the new type: gear spreads Roll / Result / Dice
 * Modifiers over every skill (ModifierHelpers.explodeMod), a weapon keeps them to its own attacks.
 */
import ModifierHelpers from "./modifiers.js";
import { AE_MODES } from "../config/ffg-active-effect-modes.js";
import { markDeleted } from "./update-operators.js";

/** The weapon fields gear has no place for, kept in the profile flag. */
const WEAPON_ONLY = ["hardpoints", "skill", "characteristic", "damage", "crit", "range", "special", "ammo", "status"];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.ItemTypeSwitch.${key}`, data) : game.i18n.localize(`SWFFG.ItemTypeSwitch.${key}`));

export default class ItemTypeSwitch {
  /** @returns {boolean} whether an item can be switched to gear: a personal weapon in someone's inventory */
  static canUseAsGear(item) {
    return item?.type === "weapon" && item.isEmbedded && item.isOwner;
  }

  /** @returns {boolean} whether an item is gear that was switched from a weapon */
  static canUseAsWeapon(item) {
    const profile = item?.flags?.starwarsffg?.weaponProfile;
    return item?.type === "gear" && item.isOwner && Boolean(profile) && typeof profile === "object";
  }

  /**
   * The header menu entries for an item sheet.
   * @param {ItemSheetFFG} sheet
   * @returns {object[]}
   */
  static headerControls(sheet) {
    const item = sheet?.item ?? sheet?.document;
    if (!sheet?.isEditable) return [];
    if (this.canUseAsGear(item)) {
      return [{ action: "ffgUseAsGear", icon: "fa-solid fa-box", label: "SWFFG.ItemTypeSwitch.ToGear", onClick: () => this.switchFromSheet(sheet, "gear") }];
    }
    if (this.canUseAsWeapon(item)) {
      return [{ action: "ffgUseAsWeapon", icon: "fa-solid fa-bomb", label: "SWFFG.ItemTypeSwitch.ToWeapon", onClick: () => this.switchFromSheet(sheet, "weapon") }];
    }
    return [];
  }

  /** Switch the sheet's item, then open the sheet again: the type decides its layout. */
  static async switchFromSheet(sheet, type) {
    const item = sheet.item ?? sheet.document;
    await sheet.close();
    const switched = type === "gear" ? await this.useAsGear(item) : await this.useAsWeapon(item);
    if (switched) switched.sheet?.render({ force: true });
  }

  /**
   * @param {Item} item a weapon
   * @returns {Promise<?Item>} the same item, now gear
   */
  static async useAsGear(item) {
    if (!this.canUseAsGear(item)) return null;
    const source = foundry.utils.deepClone(item._source.system ?? {});
    const profile = {};
    for (const key of WEAPON_ONLY) {
      if (key in source) profile[key] = source[key];
      delete source[key];
    }
    await item.update({ type: "gear", system: new foundry.data.operators.ForcedReplacement(source), flags: { starwarsffg: { weaponProfile: profile } } });
    await this._rebuildModifierEffects(item);
    ui.notifications?.info(t("ToGearDone", { name: item.name }));
    return item;
  }

  /**
   * @param {Item} item gear switched from a weapon
   * @returns {Promise<?Item>} the same item, a weapon again
   */
  static async useAsWeapon(item) {
    if (!this.canUseAsWeapon(item)) return null;
    const source = foundry.utils.deepClone(item._source.system ?? {});
    const profile = foundry.utils.deepClone(item.flags.starwarsffg.weaponProfile);
    const update = { type: "weapon", system: new foundry.data.operators.ForcedReplacement({ ...source, ...profile }), flags: { starwarsffg: {} } };
    markDeleted(update.flags.starwarsffg, "weaponProfile");
    await item.update(update);
    await this._rebuildModifierEffects(item);
    ui.notifications?.info(t("ToWeaponDone", { name: item.name }));
    return item;
  }

  /**
   * Re-explode every modifier's Active Effect for the item's new type, as ItemFFG#_onUpdate does when a
   * modifier changes.
   * @param {Item} item
   */
  static async _rebuildModifierEffects(item) {
    const attributes = item.system?.attributes ?? {};
    for (const [key, attr] of Object.entries(attributes)) {
      const effect = item.effects?.find((e) => e.name === key);
      if (!effect || attr?.modtype === undefined || attr?.mod === undefined) continue;
      const changes = ModifierHelpers.explodeMod(attr.modtype, attr.mod, item.type).map((mod) => ({
        key: ModifierHelpers.getModKeyPath(mod.modType, mod.mod),
        mode: AE_MODES.ADD,
        value: attr.value,
      }));
      await ModifierHelpers.updateEffectChanges(effect, changes);
    }
  }
}
