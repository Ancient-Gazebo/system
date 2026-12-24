/**
 * Using a stimpack or an emergency repair patch: from the healing box on the sheet, from the inventory, or from
 * the action HUD (integrations/stylish-action-hud.js).
 *
 * The two are counted apart (`system.stats.medical.uses` and `.patchUses`): a stimpack heals 5, then 4, 3, 2 and 1,
 * a patch a flat 3, and both stop at five uses until the character rests.
 */
import PcForms from "./pc-forms.js";

const MAX_USES = 5;
const PATCH_HEAL = 3;

export default class MedicalItems {
  /** "1" is a stimpack, "2" a repair patch, anything else is no medical item. */
  static kind(item) {
    const type = Number(item?.flags?.starwarsffg?.config?.medicalType) || 0;
    return type === 1 ? "stim" : type === 2 ? "patch" : null;
  }

  static usesPath(kind) {
    return kind === "patch" ? "system.stats.medical.patchUses" : "system.stats.medical.uses";
  }

  static used(actor, kind) {
    return Number(foundry.utils.getProperty(actor, this.usesPath(kind))) || 0;
  }

  /** Wounds the next use heals, 0 once five were used. */
  static heals(actor, kind) {
    const used = this.used(actor, kind);
    if (used >= MAX_USES) return 0;
    return kind === "patch" ? PATCH_HEAL : Math.max(MAX_USES - used, 0);
  }

  static label(actor, kind) {
    if (kind === "patch") return game.i18n.localize("SWFFG.DefaultPatchItemName");
    return actor?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
  }

  /** The Sheet Options toggles: stimpacks are on unless switched off, repair patches off unless switched on. */
  static enabled(actor, kind) {
    const config = actor?.flags?.starwarsffg?.config;
    return kind === "patch" ? config?.enableRepairPatches === true : config?.enableStimpacks !== false;
  }

  /** One use: count it, heal and say so. @returns {Promise<boolean>} whether there was one left */
  static async apply(actor, kind) {
    const used = this.used(actor, kind);
    if (used >= MAX_USES) return false;
    const heal = this.heals(actor, kind);
    const wounds = Number(actor.system?.stats?.wounds?.value) || 0;
    ChatMessage.create({
      speaker: { alias: actor.name },
      content: `<i>${game.i18n.localize("SWFFG.MedicalItemUse")} ${foundry.utils.escapeHTML(this.label(actor, kind))} #${used + 1} (${heal})</i>`,
    });
    await actor.update({ [this.usesPath(kind)]: used + 1, "system.stats.wounds.value": Math.max(wounds - heal, 0) });
    // Just To Take The Edge Off... (helpers/pc-forms.js)
    if (kind !== "patch") await PcForms.tookDrug(actor);
    return true;
  }

  /** Use one from the inventory: it is always consumed, the last one with its item. */
  static async useItem(actor, item) {
    const kind = this.kind(item);
    if (!kind) return;
    if (!this.enabled(actor, kind)) {
      return ui.notifications.warn(game.i18n.format("SWFFG.MedicalItemDisabled", { name: this.label(actor, kind) }));
    }
    const count = Number(item.system?.quantity?.value) || 0;
    if (count <= 0) return;
    if (this.used(actor, kind) >= MAX_USES) {
      return ui.notifications.info(game.i18n.format("SWFFG.MedicalItemMaxed", { name: this.label(actor, kind) }));
    }
    if (count === 1) await item.delete();
    else await item.update({ "system.quantity.value": count - 1 });
    await this.apply(actor, kind);
  }
}
