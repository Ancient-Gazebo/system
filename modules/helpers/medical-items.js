/**
 * Using a stimpack or an emergency repair patch: from the healing box on the sheet, from the inventory, or from
 * the action HUD (integrations/stylish-action-hud.js).
 *
 * The two are counted apart (`system.stats.medical.uses` and `.patchUses`): a stimpack heals 5, then 4, 3, 2 and 1,
 * a patch a flat 3, and both stop at five uses until the character rests.
 *
 * A stimpack does nothing for a droid, a patch does (house ruling, 6.0.43).
 *
 * Stimpack Specialization and Repair Patch Specialization (Talent Automation) add a wound per rank of whoever applies
 * it. The character's own ranks count by themselves; when somebody else at hand has more, the one applying it is asked for.
 */
import Medicine from "./medicine.js";
import PcForms from "./pc-forms.js";
import TalentAutomation from "./talent-automation.js";
import { activeCombat } from "./combat-turns.js";
import { askChoices, tokenOf, tokensNear } from "./talent-combat.js";
import TalentUpgrades from "./talent-upgrades.js";

const MAX_USES = 5;
const PATCH_HEAL = 3;
const SPECIALIZATION = { stim: "Stimpack Specialization", patch: "Repair Patch Specialization" };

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

  /**
   * Whether it does nothing for this actor: a stimpack for a droid. The healing box counts as stimpacks unless the
   * sheet calls it something else ("Oil Patches"); `item` is the one used from the inventory, if any.
   */
  static refuses(actor, kind, item = null) {
    if (kind !== "stim" || !Medicine.isOrSoundsDroid(actor)) return false;
    return !!item || /stim/i.test(this.label(actor, kind));
  }

  static _warnDroid(actor) {
    ui.notifications.warn(game.i18n.format(`SWFFG.MedicalItemDroid${this.enabled(actor, "patch") ? "" : "PatchesOff"}`, { name: actor.name }));
  }

  /** Wounds the next use heals when `healer` applies it, 0 once five were used or when it does nothing for them. */
  static heals(actor, kind, healer = actor) {
    const used = this.used(actor, kind);
    if (used >= MAX_USES || this.refuses(actor, kind)) return 0;
    return (kind === "patch" ? PATCH_HEAL : MAX_USES - used) + TalentAutomation.ranks(healer, SPECIALIZATION[kind]);
  }

  /**
   * Others who would heal more than the character does alone: in a fight the allies engaged with it, otherwise the
   * player characters.
   */
  static specialists(actor, kind) {
    if (!TalentAutomation.enabled) return [];
    const own = this.heals(actor, kind);
    let others = [];
    if (activeCombat()) {
      const token = tokenOf(actor);
      others = token ? tokensNear(token).map((other) => other.actor) : [];
    } else if (actor.hasPlayerOwner) others = game.actors.filter((other) => other.type === "character" && other.hasPlayerOwner);
    return [...new Set(others)].filter((other) => other && other.uuid !== actor.uuid && this.heals(actor, kind, other) > own);
  }

  /** @returns {Promise<?Actor>} who applies it, asked only when it matters; null when the use is called off */
  static async chooseHealer(actor, kind) {
    const others = this.specialists(actor, kind);
    if (!others.length) return actor;
    const line = (key, healer) => game.i18n.format(`SWFFG.MedicalSpecialist.${key}`, { name: healer.name, count: this.heals(actor, kind, healer) });
    const answer = await askChoices({
      title: this.label(actor, kind),
      hint: game.i18n.format("SWFFG.MedicalSpecialist.Hint", { name: actor.name, talent: SPECIALIZATION[kind] }),
      choices: [{ value: actor.uuid, label: line("Other", actor), checked: true }, ...others.map((other) => ({ value: other.uuid, label: line("Choice", other) }))],
      one: true,
    });
    if (!answer) return null;
    return others.find((other) => other.uuid === answer.values[0]) ?? actor;
  }

  /** What a night's rest sets back: the uses of both, and of medicines counted by the day (helpers/substances.js). */
  static restUpdate(actor) {
    const update = { "system.stats.medical.uses": 0, "system.stats.medical.patchUses": 0 };
    for (const key of Object.keys(actor?.flags?.starwarsffg?.dailyUses ?? {})) update[`flags.starwarsffg.dailyUses.${key}`] = 0;
    return update;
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

  /**
   * One use: count it, heal and say so.
   * @param {Actor} actor
   * @param {"stim"|"patch"} kind
   * @param {?Actor} [healer]  who applies it, when that was asked already
   * @param {object} [options]
   * @param {number} [options.weaker]  wounds fewer (a crafted one that came out Watered Down)
   * @returns {Promise<boolean>} whether one was used
   */
  static async apply(actor, kind, healer = null, { weaker = 0 } = {}) {
    if (this.refuses(actor, kind)) return this._warnDroid(actor), false;
    if (this.used(actor, kind) >= MAX_USES) return false;
    healer ??= await this.chooseHealer(actor, kind);
    // read again: the question may have stood open for a while
    const used = this.used(actor, kind);
    if (!healer || used >= MAX_USES) return false;
    const heal = Math.max(0, this.heals(actor, kind, healer) - weaker);
    const by = TalentAutomation.ranks(healer, SPECIALIZATION[kind]) > 0 ? ` - ${foundry.utils.escapeHTML(healer.uuid === actor.uuid ? SPECIALIZATION[kind] : `${healer.name}, ${SPECIALIZATION[kind]}`)}` : "";
    const wounds = Number(actor.system?.stats?.wounds?.value) || 0;
    ChatMessage.create({
      speaker: { alias: actor.name },
      content: `<i>${game.i18n.localize("SWFFG.MedicalItemUse")} ${foundry.utils.escapeHTML(this.label(actor, kind))} #${used + 1} (${heal})${by}</i>`,
    });
    await actor.update({ [this.usesPath(kind)]: used + 1, "system.stats.wounds.value": Math.max(wounds - heal, 0) });
    // Just To Take The Edge Off... (helpers/pc-forms.js)
    if (kind !== "patch") await PcForms.tookDrug(actor);
    else await TalentUpgrades.patched(actor, healer);
    return true;
  }

  /** Use one from the inventory: it is always consumed, the last one with its item. */
  static async useItem(actor, item) {
    const kind = this.kind(item);
    if (!kind) return;
    if (this.refuses(actor, kind, item)) return this._warnDroid(actor);
    if (!this.enabled(actor, kind)) {
      return ui.notifications.warn(game.i18n.format("SWFFG.MedicalItemDisabled", { name: this.label(actor, kind) }));
    }
    const count = Number(item.system?.quantity?.value) || 0;
    if (count <= 0) return;
    if (this.used(actor, kind) >= MAX_USES) {
      return ui.notifications.info(game.i18n.format("SWFFG.MedicalItemMaxed", { name: this.label(actor, kind) }));
    }
    // what a crafter put into it (helpers/substances.js)
    const { default: Substances } = await import("./substances.js");
    const extras = Substances.enabled ? Substances.extrasOf(item) : null;
    const healer = await this.chooseHealer(actor, kind);
    // read again: the question may have stood open while others were used
    const left = Number(actor.items.get(item.id)?.system?.quantity?.value) || 0;
    if (!healer || left <= 0 || this.used(actor, kind) >= MAX_USES) return;
    if (left === 1) await item.delete();
    else await item.update({ "system.quantity.value": left - 1 });
    if (extras) return Substances.administer(actor, { name: item.name, kind: "drug", spec: { medical: kind, healer: healer.uuid, extras } }, { by: actor.uuid });
    await this.apply(actor, kind, healer);
  }
}
