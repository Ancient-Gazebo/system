import PopoutModifiers from "../popout-modifiers.js";
import { AE_MODES } from "../config/ffg-active-effect-modes.js";
import { characteristicDiceFields } from "../config/ffg-modifiers.js";
import TalentTree from "./talent-tree.js";
import { workingAttachments } from "./working-attachments.js";

export default class ModifierHelpers {
  /**
   * Calculate total value from embedded items
   * @param  {array} items
   * @param  {string} key
   */
  static getCalculatedValueFromItems(items, key, modtype, includeSource) {
    // NOTE: the non-includeSource path used to return 0, which made this whole function a no-op for
    // stat aggregation (it is never called with includeSource=true in practice). It now returns the
    // accumulated total so installed item modifications actually contribute. See the return below.
    let total = 0;
    let checked = false;
    let sources = [];
    // Tracks unranked specialization talents already counted in this aggregation. The same
    // unranked talent can be learned in multiple specialization trees (the FFG cross-tree rule
    // auto-purchases it for free once reached), but its modifiers must only be applied once.
    // Ranked talents legitimately stack and are never added here.
    const seenUnrankedSpecTalents = new Set();

    try {
      items.forEach((item) => {
        if (!item) {
          // don't process null items
          return;
        }
        if (Object.keys(item.system).includes("active") && item.system.active === false) {
          // there is a mod or something, and it's not active - don't process it
          return;
        }
        if (item.system?.equippable && item.system.equippable.carried === false) {
          // an item the character left behind contributes nothing at all, whatever its equip flag
          // says. The sheet keeps "equipped" false on anything set down, so this is belt-and-braces
          // against an API/macro write that only touched the carried key.
          return;
        }
        if (item.type === "gear" && item.system?.equippable && !item.system.equippable.equipped) {
          // unequipped gear contributes no modifiers (dice pool bonuses, etc.)
          return;
        }
        if (item.system?.attributes) {
          const attrsToApply = Object.keys(item.system.attributes)
            .filter((id) => (item.system.attributes[id].mod === key || item.system.attributes[id].mod === "*") && item.system.attributes[id].modtype === modtype)
            .map((i) => item.system.attributes[i]);
          if (item.type === "armour" || item.type === "weapon" || item.type === "itemattachment") {
            if (item?.system?.equippable?.equipped || item.type === "itemattachment") {
              if (item.system?.itemmodifier) {
                total += this.getCalculatedValueFromItems(item.system.itemmodifier, key, modtype);
              }
              if (item.system?.itemattachment && item?.system?.equippable?.equipped) {
                total += this.getCalculatedValueFromItems(workingAttachments(item), key, modtype);
              }
              if (key === "Soak" && item.system?.soak) {
                sources.push({ modtype, key, name: item.name, value: item.system.soak.adjusted, type: item.type });
                total += parseInt(item.system.soak.adjusted, 10);
              }
              if ((key === "Defence-Melee" || key === "Defence-Ranged") && item.system?.defence) {
                // get the highest defense item
                const shouldUse = items.filter((i) => item.system.defence >= i.system.defence).length >= 0;
                if (shouldUse) {
                  sources.push({ modtype, key, name: item.name, value: item.system.defence.adjusted, type: item.type });
                  total += parseInt(item.system.defence.adjusted, 10);
                }
              }
              if (attrsToApply.length > 0) {
                attrsToApply.forEach((attr) => {
                  if (modtype === "Career Skill" || modtype === "Force Boost") {
                    if (attr.value) {
                      sources.push({ modtype, key, name: item.name, value: true, type: item.type });
                      checked = true;
                    }
                  } else {
                    sources.push({ modtype, key, name: item.name, value: attr.value, type: item.type });
                    total += (parseInt(attr.value, 10) || 0);
                  }
                });
              }
            }
          } else if (item.type === "forcepower" || item.type === "specialization" || item.type === "signatureability") {
            // apply basic force power/specialization modifiers
            if (attrsToApply.length > 0) {
              attrsToApply.forEach((attr) => {
                if (modtype === "Career Skill" || modtype === "Force Boost") {
                  if (attr.value) {
                    sources.push({ modtype, key, name: item.name, value: true, type: item.type });
                    checked = true;
                  }
                } else {
                  if ((modtype === "ForcePool" && total === 0) || modtype !== "ForcePool") {
                    sources.push({ modtype, key, name: item.name, value: attr.value, type: item.type });
                    total += (parseInt(attr.value, 10) || 0);
                  }
                }
              });
            }
            let upgrades;
            if (item.type === "forcepower" || item.type === "signatureability") {
              // apply force power upgrades
              upgrades = Object.keys(item.system.upgrades)
                .filter((k) => item.system.upgrades[k].islearned)
                .map((k) => {
                  return {
                    type: "talent",
                    name: `${item.name}: ${item.system.upgrades[k].name}`,
                    system: {
                      attributes: item.system.upgrades[k]?.attributes ? item.system.upgrades[k]?.attributes : {},
                      ranks: {
                        ranked: false,
                        current: 1,
                      },
                    },
                  };
                });
            } else if (item.type === "specialization") {
              // apply specialization talent modifiers
              upgrades = Object.keys(item.system.talents)
                .filter((k) => item.system.talents[k].islearned)
                .filter((k) => {
                  const talent = item.system.talents[k];
                  // ranked talents stack across trees; unnamed/blank slots are left alone
                  if (talent.isRanked || !talent.name) return true;
                  // an unranked talent learned in more than one tree only contributes once
                  if (seenUnrankedSpecTalents.has(talent.name)) return false;
                  seenUnrankedSpecTalents.add(talent.name);
                  return true;
                })
                .map((k) => {
                  return {
                    type: "talent",
                    name: `${item.name}: ${item.system.talents[k].name}`,
                    system: {
                      attributes: item.system.talents[k].attributes,
                      ranks: {
                        ranked: item.system.talents[k].isRanked,
                        current: 1,
                      },
                    },
                  };
                });
            }
            if (modtype === "Career Skill" || modtype === "Force Boost") {
              if (this.getCalculatedValueFromItems(upgrades, key, modtype)) {
                sources.push({ modtype, key, name: item.name, value: true, type: item.type });
                checked = true;
              }
            } else {
              if (includeSource) {
                const subValues = this.getCalculatedValueFromItems(upgrades, key, modtype, includeSource);
                total += subValues.total;
                sources = sources.concat(subValues.sources);
              } else {
                const subValues = this.getCalculatedValueFromItems(upgrades, key, modtype);
                total += subValues;
              }
            }
          } else {
            if (attrsToApply.length > 0) {
              attrsToApply.forEach((attr) => {
                if (modtype === "Career Skill" || modtype === "Force Boost") {
                  if (attr.value) {
                    sources.push({ modtype, key, name: item.name, value: true, type: item.type });
                    checked = true;
                  }
                } else {
                  if (item.type === "talent") {
                    let multiplier = 1;
                    if (item.system.ranks.ranked) {
                      multiplier = item.system.ranks.current;
                    }
                    sources.push({ modtype, key, name: item.name, value: attr.value * multiplier, type: item.type });
                    total += (parseInt(attr.value, 10) || 0) * multiplier;
                  } else if (item.type === "itemmodifier" || (!item.type && item.system?.rank !== undefined)) {
                    // a modification applies once per rank, on an attachment as it does on the item itself
                    const ranks = Math.max(parseInt(item.system.rank, 10) || 1, 1);
                    sources.push({ modtype, key, name: item.name, value: attr.value * ranks, type: item.type });
                    total += (parseInt(attr.value, 10) || 0) * ranks;
                  } else {
                    const quantity = (isNaN(item.system?.quantity?.value)) ? 1 : item.system.quantity.value;
                    sources.push({ modtype, key, name: item.name, value: attr.value, type: item.type });
                    total += (parseInt(attr.value, 10) || 0) * quantity;
                  }
                }
              });
            }
          }
        }
      });
    } catch (err) {
      CONFIG.logger.warn(`Error occured while trying to calculate modifiers from item list`, err);
    }

    if (modtype === "Career Skill" || modtype === "Force Boost") {
      if (includeSource) {
        checked = true;
        return { checked, sources };
      }
      return 0;
    }

    if (includeSource) {
      return { total, sources };
    } else {
      // Previously returned 0, which silently dropped every modifier accumulated above. The only
      // callers that pass a non-empty `items` list and rely on the numeric return are the item-stat
      // aggregation in item-ffg.js (the attachment's installed optional modifications); the dice-pool
      // path always passes [] and applies each item individually via the item-own path, so it is
      // unaffected. Returning the real total is what makes installed modifications affect the item.
      return total;
    }
  }

  // TODO: this should probably be either removed or refactored
  static getCalculatedValueFromCurrentAndArray(item, items, key, modtype, includeSource) {
    let total = 0;
    let checked = false;
    let sources = [];

    let rank = item?.system?.rank;
    if(rank === null || rank === undefined) {
      rank = 1;
    }
    if (item?.system) {
      const filteredAttributes = Object.values(item.system.attributes ?? {}).filter(a => a).filter((a) => a.modtype === modtype && a.mod === key);

      filteredAttributes.forEach((attr) => {
        sources.push({ modtype, key, name: item.name, value: attr.value * rank, type: item.type });
        total += (parseInt(attr.value * rank, 10) || 0);
      });
    }

    const itemsTotal = ModifierHelpers.getCalculatedValueFromItems(items, key, modtype, includeSource);
    if (includeSource) {
      total += itemsTotal.total;
      sources = sources.concat(itemsTotal.sources);

      return { total, sources };
    } else {
      total += itemsTotal;
      return total;
    }
  }

  static getBaseValue(items, key, modtype) {
    let total = 0;

    items.forEach((item) => {
      if (item.type === "species") {
        const attrsToApply = Object.keys(item.system.attributes ?? {})
          .filter((id) => item.system.attributes[id].mod === key && item.system.attributes[id].modtype === modtype)
          .map((i) => item.system.attributes[i]);

        if (attrsToApply.length > 0) {
          attrsToApply.forEach((attr) => {
            total += (parseInt(attr.value, 10) || 0);
          });
        }
      }
    });

    return total;
  }

  /**
   * DOM event
   * @param  {object} event
   */
  static async onClickAttributeControl(event) {
    if(this.actor && !this.actor.verifyEditModeIsNotEnabled()) return;

    event.preventDefault();
    const a = event.currentTarget;
    const action = a.dataset.action;

    if (["forcepower", "signatureability", "specialization"].includes(this.object.type)) {
      // used in the direct modifiers at the top of certain item types
      const form = this.form;
      if (action === "create") {
        const nk = new Date().getTime();
        let newKey = document.createElement("div");
          newKey.innerHTML = `<input type="text" name="data.attributes.attr${nk}.key" value="attr${nk}" style="display:none;"/><select class="attribute-modtype" name="data.attributes.attr${nk}.modtype"><option value="Characteristic">Characteristic</option></select><select class="attribute-mod" name="data.attributes.attr${nk}.mod"><option value="${Object.keys(CONFIG.FFG.characteristics)[0]}">${Object.keys(CONFIG.FFG.characteristics)[0]}</option></select><input class="attribute-value" type="text" name="data.attributes.attr${nk}.value" value="0" data-dtype="Number" placeholder="0"/>`;
        form.appendChild(newKey);
        await this._onSubmit(event);
      } else if (action === "delete") {
        const li = a.closest(".attribute");
        li.parentElement.removeChild(li);
        await this._onSubmit(event);
      }
    } else {
      // Add new attribute
      if (action === "create") {
        CONFIG.logger.debug("Creating new modifier...");
        const nk = new Date().getTime();
        if (["criticaldamage", "shipattachment", "shipweapon"].includes(this.object.type)) {
          await this.object.update({
            "system.attributes": {
              [`attr${nk}`]: {
                modtype: "Vehicle Stat",
                mod: "Armour",
                value: 0,
              },
            }
          });
        } else if (["itemmodifier", "itemattachment"].includes(this.object.type)) {
          await this.object.update({
            "system.attributes": {
              [`attr${nk}`]: {
                modtype: "Stat",
                mod: "Wounds",
                value: 0,
              },
            }
          });
        } else {
          await this.object.update({
            "system.attributes": {
              [`attr${nk}`]: {
                modtype: "Stat",
                mod: "Wounds",
                value: 0,
              },
            }
          });
        }
      }
      // Remove existing attribute
      else if (action === "delete") {
        const li = a.closest(".attribute");
        li.parentElement.removeChild(li);
        await this._onSubmit(event);
      }
    }
  }

  /**
   * Create popout Modifiers Window
   * @param  {object} event
   */
  static async popoutModiferWindow(event) {
    event.preventDefault();
    const a = event.currentTarget.parentElement;

    const title = `${game.i18n.localize("SWFFG.TabModifiers")}: ${this.object.name}`;

    new PopoutModifiers(this.object, {
      title,
    }).render(true);
  }

  static async popoutModiferWindowUpgrade(event) {
    event.preventDefault();
    const a = event.currentTarget.parentElement;
    const keyname = a.dataset.itemid;

    const title = `${game.i18n.localize("SWFFG.TabModifiers")}: ${this.object.system.upgrades[keyname].name}`;

    const data = {
      parent: this.object,
      keyname,
      data: {
        data: {
          ...this.object.system.upgrades[keyname],
        },
      },
      isUpgrade: true,
    };

    new PopoutModifiers(data, {
      title,
    }).render(true);
  }

  static async getDicePoolModifiers(pool, item, items) {
    let dicePool = new DicePoolFFG(pool);

    dicePool.boost += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Boost", "Roll Modifiers");
    dicePool.setback += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Setback", "Roll Modifiers");
    dicePool.remsetback += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Remove Setback", "Roll Modifiers");
    dicePool.advantage += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Advantage", "Result Modifiers");
    dicePool.dark += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Dark", "Result Modifiers");
    dicePool.failure += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Failure", "Result Modifiers");
    dicePool.light += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Light", "Result Modifiers");
    dicePool.success += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Success", "Result Modifiers");
    dicePool.threat += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Threat", "Result Modifiers");
    dicePool.triumph += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Triumph", "Result Modifiers");
    dicePool.despair += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Despair", "Result Modifiers");

    dicePool.difficulty += ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Add Difficulty", "Dice Modifiers");
    dicePool.upgradeDifficulty(ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Upgrade Difficulty", "Dice Modifiers"));
    dicePool.upgradeDifficulty(-1 * ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Downgrade Difficulty", "Dice Modifiers"));
    dicePool.upgrade(ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Upgrade Ability", "Dice Modifiers"));
    dicePool.upgrade(-1 * ModifierHelpers.getCalculatedValueFromCurrentAndArray(item, items, "Downgrade Ability", "Dice Modifiers"));

    return dicePool;
  }

  // Returns true if data item has characteristic that impacts its damage, false otherwise
  static shouldApplyCharacteristicToDamage(data) {
    if(data.characteristic?.value !== "" && data.characteristic?.value !== undefined) {
      return true;
    }

    return false;
  }

  /**
   * Given a skill path, determine the modifier type for that skill (the revers eof getModKeyPath)
   * @param skillPath
   * @returns {string}
   */
  static getModTypeByModPath(skillPath) {
    if (skillPath.endsWith("force")) {
      return "Force Boost";
    } else if (skillPath.endsWith("decreaseDifficulty")) {
      return "Skill Decrease Difficulty";
    } else if (skillPath.endsWith("downgradeDifficulty")) {
      return "Skill Downgrade Difficulty";
    } else if (skillPath.endsWith("upgradeDifficulty")) {
      return "Skill Upgrade Difficulty";
    } else if (skillPath.endsWith("downgradeAbility")) {
      return "Skill Add Downgrade";
    } else if (skillPath.endsWith("difficulty")) {
      return "Skill Add Difficulty";
    } else if (skillPath.endsWith("advantage")) {
      return "Skill Add Advantage";
    } else if (skillPath.endsWith("dark")) {
      return "Skill Add Dark";
    } else if (skillPath.endsWith("despair")) {
      return "Skill Add Despair";
    } else if (skillPath.endsWith("failure")) {
      return "Skill Add Failure";
    } else if (skillPath.endsWith("light")) {
      return "Skill Add Light";
    } else if (skillPath.endsWith("success")) {
      return "Skill Add Success";
    } else if (skillPath.endsWith("threat")) {
      return "Skill Add Threat";
    } else if (skillPath.endsWith("triumph")) {
      return "Skill Add Triumph";
    } else if (skillPath.endsWith("upgrades")) {
      return "Skill Add Upgrade";
    } else if (skillPath.endsWith("boost")) {
      return "Skill Boost";
    } else if (skillPath.endsWith("damage")) {
      return "Skill Damage";
    } else if (skillPath.endsWith("rank")) {
      return "Skill Rank";
    } else if (skillPath.endsWith("remsetback")) {
      return "Skill Remove Setback";
    } else if (skillPath.endsWith("setback")) {
      return "Skill Setback";
    } else if (skillPath.endsWith("careerskill")) {
      return "Career Skill";
    }
  }


  /**
   * The three item-scoped modifier categories - "Result Modifiers", "Roll Modifiers" and
   * "Dice Modifiers" - mapped onto the equivalent skill-scoped modifier type, which is the only
   * shape getModKeyPath knows how to turn into an Active Effect key. See explodeMod().
   *
   * "Downgrade Ability" / "Downgrade Difficulty" subtract rather than add, so they map to their
   * own `downgrade*` skill fields, which the dice pool subtracts at read time - the same pattern
   * "Skill Decrease Difficulty" already uses. (An Active Effect change carries a single value
   * that every expanded key shares, so a sign flip cannot be expressed any other way.)
   */
  static POOL_MODIFIER_SKILL_EQUIVALENT = {
    "Result Modifiers": {
      "Add Advantage": "Skill Add Advantage",
      "Add Dark": "Skill Add Dark",
      "Add Despair": "Skill Add Despair",
      "Add Failure": "Skill Add Failure",
      "Add Light": "Skill Add Light",
      "Add Success": "Skill Add Success",
      "Add Threat": "Skill Add Threat",
      "Add Triumph": "Skill Add Triumph",
    },
    "Roll Modifiers": {
      "Add Boost": "Skill Boost",
      "Add Setback": "Skill Setback",
      "Remove Setback": "Skill Remove Setback",
    },
    "Dice Modifiers": {
      "Add Difficulty": "Skill Add Difficulty",
      "Upgrade Ability": "Skill Add Upgrade",
      "Upgrade Difficulty": "Skill Upgrade Difficulty",
      "Downgrade Ability": "Skill Downgrade Ability",
      "Downgrade Difficulty": "Skill Downgrade Difficulty",
    },
  };

  /**
   * Item types whose "Result Modifiers" are already read straight off the item at roll time by
   * DiceHelpers.getModifiers - the weapon being rolled, plus the modifications and attachments
   * installed on it. Those must NOT also be expanded into skill modifiers by explodeMod(): the
   * bonus would be counted twice on the weapon's own check, and would leak onto every unrelated
   * skill check (a Superior blaster is not meant to add an advantage to your Charm rolls).
   */
  static ITEM_SCOPED_MODIFIER_CARRIERS = ["weapon", "shipweapon", "itemmodifier", "itemattachment", "shipattachment"];

  /**
   * Given a mod and mod type, expand them into a list of mods which should be applied
   * For example, modifying Brawn also modifies Encumbrance
   * @param modType
   * @param mod
   * @param {string} [carrierType] the `type` of the item carrying the modifier, when known. Only
   *   consulted for "Result Modifiers" (see ITEM_SCOPED_MODIFIER_CARRIERS).
   * @returns {[{modType, mod}]|[{modType, mod: string},{modType, mod: string}]}
   */
  static explodeMod(modType, mod, carrierType) {
    // "Result Modifiers" (Add Success / Add Light / ...), "Roll Modifiers" (Add Boost / Add
    // Setback / Remove Setback) and "Dice Modifiers" (Add Difficulty / Upgrade Ability / ...) are
    // item-scoped by design: DiceHelpers.getModifiers reads them off the weapon being rolled.
    // Carried by anything else - a talent, gear, armour, a species - they can only reach the dice
    // pool through Active Effects, and getModKeyPath has no path for a modtype that is not tied
    // to a skill, so the effect was created with an undefined key and silently did nothing.
    //
    // Expand those into the equivalent per-skill modifier for EVERY skill, which is exactly how
    // the "... This Combat" status effects add a static symbol to every check. The result flows
    // through the existing pipeline for free: equip state (the effect is disabled while
    // unequipped), ranked-talent scaling, and the dice pool's own `skill.<symbol>` reads.
    const skillEquivalent = ModifierHelpers.POOL_MODIFIER_SKILL_EQUIVALENT[modType]?.[mod];
    if (skillEquivalent && !ModifierHelpers.ITEM_SCOPED_MODIFIER_CARRIERS.includes(carrierType)) {
      const skills = Object.keys(CONFIG.FFG?.skills ?? {});
      if (skills.length) return skills.map((skill) => ({ modType: skillEquivalent, mod: skill }));
    }

    // dice on every skill of a characteristic: not a change to the characteristic, so Brawn and Willpower
    // below must not take their thresholds along
    if (characteristicDiceFields[modType]) return [{ modType, mod }];

    const modLower = mod.toLocaleLowerCase();
    if (["defence-melee", "defense-melee"].includes(modLower)) {
      return [
        {
          modType: "Stat",
          mod: "Defence.Melee",
        },
      ];
    } else if (["defence-ranged", "defense-ranged"].includes(modLower)) {
      return [
        {
          modType: "Stat",
          mod: "Defence.Ranged",
        },
      ];
    } else if (["defence", "defense"].includes(modLower)) {
      return [
        {
          modType: "Stat",
          mod: "Defence.Melee",
        },
        {
          modType: "Stat",
          mod: "Defence.Ranged",
        },
      ];
    } else if (["Shields"].includes(mod)) {
      return [
        {
          modType: modType,
          mod: "Shields.Fore",
        },
        {
          modType: modType,
          mod: "Shields.Aft",
        },
        {
          modType: modType,
          mod: "Shields.Port",
        },
        {
          modType: modType,
          mod: "Shields.Starboard",
        },
      ];
    } else if (["Brawn"].includes(mod)) {
      return [
        {
          modType: modType,
          mod: "Brawn",
        },
        {
          modType: modType,
          mod: "Wounds",
        },
        {
          modType: modType,
          mod: "EncumbranceMax",
        },
        {
          modType: "Stat",
          mod: "Soak",
        },
      ];
    } else if (["Willpower"].includes(mod)) {
      return [
        {
          modType: modType,
          mod: "Willpower",
        },
        {
          modType: modType,
          mod: "Strain",
        },
      ];
    } else {
      return [{
        modType: modType,
        mod: mod,
      }];
    }
  }

  /**
   * Given a modifier type and selection, determine the property path for an active effect to apply changes to
   * @param modType
   * @param mod
   * @returns {string}
   */
  static getModKeyPath(modType, mod) {
    if (["Wounds", "Strain", "EncumbranceMax", "Speed", "Hulltrauma", "Systemstrain"].includes(mod)) {
      modType = "Threshold";
    }
    if (characteristicDiceFields[modType]) {
      return `system.characteristics.${mod}.dice.${characteristicDiceFields[modType]}`;
    } else if (modType === "Characteristic") {
      return `system.characteristics.${mod}.value`;
    } else if (modType === "Stat All" || modType === "Stat") {
      if (mod === "ForcePool") {
        return `system.stats.forcePool.max`;
      } else if (mod === "Defence.Melee") {
        return `system.stats.defence.melee`;
      } else if (mod === "Defence.Ranged") {
        return `system.stats.defence.ranged`;
      } else {
        return `system.stats.${mod.toLocaleLowerCase()}.value`;
      }
    } else if (modType === "Threshold") {
      if (mod === "Hulltrauma") {
        return `system.stats.hullTrauma.max`;
      } else if (mod === "Systemstrain") {
        return `system.stats.systemStrain.max`;
      } else if (mod === "EncumbranceMax") {
        // the mod for this is different, so don't simply return the mod value
        return `system.stats.encumbrance.max`;
      } else {
        return `system.stats.${mod.toLocaleLowerCase()}.max`;
      }
    } else if (modType === "Force Boost") {
      return `system.skills.${mod}.force`;
    } else if (modType === "Skill Add Advantage") {
      return `system.skills.${mod}.advantage`;
    } else if (modType === "Skill Add Dark") {
      return `system.skills.${mod}.dark`;
    } else if (modType === "Skill Add Despair") {
      return `system.skills.${mod}.despair`;
    } else if (modType === "Skill Add Failure") {
      return `system.skills.${mod}.failure`;
    } else if (modType === "Skill Add Light") {
      return `system.skills.${mod}.light`;
    } else if (modType === "Skill Add Success") {
      return `system.skills.${mod}.success`;
    } else if (modType === "Skill Add Threat") {
      return `system.skills.${mod}.threat`;
    } else if (modType === "Skill Add Triumph") {
      return `system.skills.${mod}.triumph`;
    } else if (modType === "Skill Add Upgrade") {
      return `system.skills.${mod}.upgrades`;
    } else if (modType === "Skill Add Difficulty") {
      return `system.skills.${mod}.difficulty`;
    } else if (modType === "Skill Upgrade Difficulty") {
      return `system.skills.${mod}.upgradeDifficulty`;
    } else if (modType === "Skill Downgrade Ability" || modType === "Skill Add Downgrade") {
      return `system.skills.${mod}.downgradeAbility`;
    } else if (modType === "Skill Downgrade Difficulty") {
      return `system.skills.${mod}.downgradeDifficulty`;
    } else if (modType === "Skill Boost") {
      return `system.skills.${mod}.boost`;
    } else if (modType === "Skill Damage") {
      return `system.skills.${mod}.damage`;
    } else if (modType === "Skill Decrease Difficulty") {
      return `system.skills.${mod}.decreaseDifficulty`;
    } else if (modType === "Skill Rank") {
      return `system.skills.${mod}.rank`;
    } else if (modType === "Skill Remove Setback") {
      return `system.skills.${mod}.remsetback`;
    } else if (modType === "Skill Setback") {
      return `system.skills.${mod}.setback`;
    } else if (modType === "Career Skill") {
      return `system.skills.${mod}.careerskill`;
    } else if (modType === "Vehicle Stat") {
      if (mod === "Shields.Fore") {
        return `system.stats.shields.fore`;
      } else if (mod === "Shields.Aft") {
        return `system.stats.shields.aft`;
      } else if (mod === "Shields.Port") {
        return `system.stats.shields.port`;
      } else if (mod === "Shields.Starboard") {
        return `system.stats.shields.starboard`;
      } else if (mod === "Vehicle.Hardpoints") {
        return `system.stats.customizationHardPoints.value`;
      } else {
        return `system.stats.${mod.toLocaleLowerCase()}.value`;
      }
    } else if (["Weapon Stat", "Armor Stat"].includes(modType) && mod === "encumbrance") {
        return `system.stats.encumbrance.value`;
    } else if (modType === "Armor Stat" && mod === "soak") {
        return `system.stats.soak.value`;
    } else {
      // TODO: this probably shouldn't be a UI notification in the released version
      CONFIG.logger.debug(`Unknown mod type: ${modType}`);
      //ui.notifications.warn(`Unknown mod type: ${modType}`);
    }
  }

  /**
   * The complete (inherent) change list of a species, derived from its stored attributes.
   *
   * One change per key: Brawn and Wounds both explode onto `system.stats.wounds.max` (Willpower and
   * Strain onto strain.max), and the derived thresholds are then set outright from the raw values -
   * WT = Wounds + Brawn, ST = Strain + Willpower, encumbrance = Brawn (the flat 5 is derived on the
   * actor). This is the shape the species sheet writes on save. The create path and the OggDude
   * importer used to keep one change per source AND add the characteristic onto each of them, so a
   * species created with its stats already filled in (every imported species) applied e.g. wounds
   * 8 + 11 instead of 11, and dropping it on a character doubled that to 22.
   *
   * User modifiers ("attr*" keys) live in their own effects and are skipped.
   * @param {object} attributes the species' `system.attributes`
   * @returns {object[]} change data
   */
  static buildSpeciesInherentChanges(attributes) {
    const changes = [];
    for (const [key, attr] of Object.entries(attributes ?? {})) {
      if (key.startsWith("attr")) continue;
      if (!attr || typeof attr !== "object" || !attr.modtype) continue;
      for (const curMod of ModifierHelpers.explodeMod(attr.modtype, key, "species")) {
        const changeKey = ModifierHelpers.getModKeyPath(curMod.modType, curMod.mod);
        if (!changeKey) continue;
        const existing = changes.find((c) => c.key === changeKey);
        if (existing) existing.value = attr.value;
        else changes.push({ key: changeKey, mode: AE_MODES.ADD, value: attr.value });
      }
    }
    const num = (value) => parseInt(value, 10) || 0;
    const brawn = num(attributes?.Brawn?.value);
    const willpower = num(attributes?.Willpower?.value);
    for (const change of changes) {
      if (change.key === "system.stats.wounds.max") change.value = num(attributes?.Wounds?.value) + brawn;
      else if (change.key === "system.stats.strain.max") change.value = num(attributes?.Strain?.value) + willpower;
      else if (change.key === "system.stats.encumbrance.max") change.value = brawn;
    }
    return changes;
  }

  /**
   * Every place on an item that can hold user-created modifiers ("attr*" entries), as
   * `{attrs, disabled}` scopes. A modifier on the item itself always applies; one on a
   * specialization talent box or a Force power / signature ability upgrade box only applies once
   * that box is learned.
   *
   * @param {Item} item
   * @returns {Array<{attrs: object, learned: boolean}>}
   */
  static attributeScopes(item) {
    const scopes = [];
    const own = item?.system?.attributes;
    if (own && typeof own === "object") scopes.push({attrs: own, learned: true});

    const boxField = item?.type === "specialization" ? "talents"
      : (["forcepower", "signatureability"].includes(item?.type) ? "upgrades" : null);
    if (boxField) {
      for (const box of Object.values(item.system?.[boxField] ?? {})) {
        if (!box?.attributes || typeof box.attributes !== "object") continue;
        scopes.push({attrs: box.attributes, learned: TalentTree._bool(box.islearned)});
      }
    }
    return scopes;
  }

  /**
   * Rebuild the Active Effects that back an item's user-created modifiers ("attr*" entries in
   * `system.attributes`, and in each talent / upgrade box of a tree) from the modifiers themselves.
   *
   * Modifiers are bound to their effect BY NAME - the effect is named after the attribute key - and
   * nothing but a save through the item sheet (applyActiveEffectOnUpdate, below) ever creates that
   * pairing. Once the two drift apart, the item silently stops applying its modifiers: the effects
   * it still carries answer to keys the item no longer has, and the keys it does have have no
   * effect at all. A copy dragged onto an actor inherits the broken pairing verbatim, so the
   * modifier only ever reappears after the copy happens to be edited and saved - which is why a
   * ranked talent could show three ranks while applying two.
   *
   * This reconciles the item back to its own modifiers:
   *   - an "attr*" modifier with no effect of that name gets one created;
   *   - an "attr*" modifier whose effect exists but holds no changes gets those rebuilt;
   *   - an "attr*" effect whose name matches no modifier AND which carries no changes is deleted,
   *     since it is a provably inert leftover. Orphans that still hold changes are left alone -
   *     they may be doing real work under a name this code does not own.
   * Effects that already carry changes are never rewritten, so equip gating, learned state and the
   * tree rules are untouched. A newly created box effect starts suspended unless some box holding
   * that key is already learned; callers that own an actor should still re-run
   * ItemHelpers.syncAEStatus afterwards, which owns the cross-tree duplicate rule.
   *
   * Safe to call repeatedly: on a healthy item it does nothing.
   *
   * @param {Item} item                      the item to reconcile
   * @returns {Promise<{created: number, rebuilt: number, deleted: number}>} what it had to repair
   */
  static async reconcileAttributeEffects(item) {
    const result = {created: 0, rebuilt: 0, deleted: 0};
    const scopes = ModifierHelpers.attributeScopes(item);
    if (!scopes.length) return result;

    // One effect per key, not per box: several boxes of the same talent can share a key (a tree
    // built in bulk does exactly that), and they are meant to share the single effect. It applies
    // as soon as ANY box holding it is learned.
    const wanted = new Map();
    for (const scope of scopes) {
      for (const [key, attribute] of Object.entries(scope.attrs)) {
        if (!key.startsWith("attr")) continue; // inherent entries are owned by the "(inherent)" effect
        const entry = wanted.get(key);
        if (entry) entry.learned ||= scope.learned;
        else wanted.set(key, {attribute, learned: scope.learned});
      }
    }
    if (!wanted.size) return result;

    const existing = item.getEmbeddedCollection("ActiveEffect");
    const toCreate = [];
    const toUpdate = [];
    for (const [key, {attribute, learned}] of wanted.entries()) {
      // A legacy entry with no target (no `mod`, or no modtype) has nothing to apply, and explodeMod
      // throws on it - which, from ItemFFG._onCreate, aborted everything after it (the equip-state
      // sync included) for an item that merely carried one such row.
      if (typeof attribute?.mod !== "string" || !attribute?.modtype) continue;
      const match = existing.find(effect => effect.name === key);
      // A healthy pairing is left completely alone. A matched effect that carries NO changes is the
      // same failure wearing a different hat - the modifier is stored, the effect that should apply
      // it is empty - so it gets its changes rebuilt. An effect that already has changes is never
      // rewritten here; that is the item sheet's job.
      if (match && (match._source.changes ?? []).length) continue;
      const explodedMods = ModifierHelpers.explodeMod(attribute?.modtype, attribute?.mod, item.type) ?? [];
      const changes = [];
      for (const curMod of explodedMods) {
        const changeKey = ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']);
        // Weapon/armour/vehicle stat modifiers have no actor path; they are read off the item
        // itself, so creating an effect for them would add a change with an undefined key.
        if (changeKey) {
          changes.push({
            key: changeKey,
            mode: AE_MODES.ADD,
            value: attribute.value,
          });
        }
      }
      if (!changes.length) continue;
      if (match) {
        CONFIG.logger.debug(`Rebuilding empty Active Effect ${key} on ${item.name}`);
        toUpdate.push({_id: match.id, changes: changes});
      } else {
        CONFIG.logger.debug(`Recreating missing Active Effect ${key} on ${item.name}`);
        toCreate.push({name: key, img: item.img, changes: changes, disabled: !learned});
      }
    }

    const toDelete = existing
      .filter(effect => effect.name?.startsWith("attr")
        && !wanted.has(effect.name)
        && !(effect._source.changes ?? []).length)
      .map(effect => effect.id);

    if (toUpdate.length) {
      await item.updateEmbeddedDocuments("ActiveEffect", toUpdate);
      result.rebuilt = toUpdate.length;
    }
    if (toCreate.length) {
      await item.createEmbeddedDocuments("ActiveEffect", toCreate);
      result.created = toCreate.length;
    }
    if (toDelete.length) {
      await item.deleteEmbeddedDocuments("ActiveEffect", toDelete);
      result.deleted = toDelete.length;
    }
    return result;
  }

  /**
   * Keep one Active Effect per modifier of an actor's own Modifiers tab (character, rival, nemesis,
   * minion: `system.attributes`). Those modifiers were stored but never applied: items get their
   * effects from the item sheet's save (applyActiveEffectOnUpdate), and nothing did the same for an
   * actor, so a Wounds +2 typed on a character changed nothing.
   *
   * The effects are found by `flags.starwarsffg.actorModifier` (the modifier's key), never by name,
   * so XP purchases, statuses and other actor-level effects are never touched. Created, rewritten
   * and deleted to match the list; an effect's enabled state is the user's (the Effects tab), and
   * is left alone. Not run while edit mode is on: that mode suspends the actor's effects in memory
   * only, and an effect made in between would apply to the base values being edited. Turning edit
   * mode off runs it.
   * @param {Actor} actor
   * @returns {Promise<{created: number, updated: number, deleted: number}>}
   */
  static async syncActorModifierEffects(actor) {
    const result = {created: 0, updated: 0, deleted: 0};
    if (!actor || !["character", "rival", "nemesis", "minion"].includes(actor.type)) return result;
    if (actor.getFlag("starwarsffg", "config.enableEditMode")) return result;
    const attributes = actor._source?.system?.attributes ?? {};
    const wanted = new Map();
    for (const [key, attribute] of Object.entries(attributes)) {
      // Only the tab's own rows ("attr" + a timestamp, from the + button). The SWA adversary
      // importer keeps a record of the stat block under other keys (Soak, every skill rank) whose
      // values are already in the stored stats: applying them would count them twice.
      if (!key.startsWith("attr") || !attribute || typeof attribute !== "object") continue;
      if (typeof attribute.mod !== "string" || !attribute.mod || !attribute.modtype) continue;
      const value = attribute.modtype === "Career Skill" ? !!attribute.value : (Number(attribute.value) || 0);
      const changes = [];
      for (const curMod of ModifierHelpers.explodeMod(attribute.modtype, attribute.mod, actor.type) ?? []) {
        const changeKey = ModifierHelpers.getModKeyPath(curMod.modType, curMod.mod);
        if (changeKey) changes.push({key: changeKey, mode: AE_MODES.ADD, value});
      }
      if (!changes.length) continue;
      const label = game.i18n.localize(Object.values(CONFIG.FFG?.allowableModifierChoices?.[attribute.modtype] ?? {})
        .find((choice) => choice?.value === attribute.mod)?.label ?? attribute.mod);
      const shown = typeof value === "boolean" ? "" : ` ${value >= 0 ? "+" : ""}${value}`;
      wanted.set(key, {name: `${game.i18n.localize("SWFFG.Modifier")}: ${label}${shown}`, changes});
    }

    const owned = actor.effects.filter((effect) => effect.getFlag("starwarsffg", "actorModifier"));
    const toCreate = [];
    const toUpdate = [];
    const toDelete = [];
    const seen = new Set();
    for (const effect of owned) {
      const key = effect.getFlag("starwarsffg", "actorModifier");
      const want = wanted.get(key);
      if (!want || seen.has(key)) {
        toDelete.push(effect.id);
        continue;
      }
      seen.add(key);
      const stored = effect._source?.changes ?? effect._source?.system?.changes ?? [];
      const sameChanges = ModifierHelpers._changesSignature(stored) === ModifierHelpers._changesSignature(want.changes);
      if (!sameChanges || effect.name !== want.name) {
        toUpdate.push({_id: effect.id, name: want.name, ...(sameChanges ? {} : {changes: want.changes})});
      }
    }
    for (const [key, want] of wanted.entries()) {
      if (seen.has(key)) continue;
      toCreate.push({name: want.name, img: "icons/svg/upgrade.svg", changes: want.changes, flags: {starwarsffg: {actorModifier: key}}});
    }

    if (toDelete.length) {
      await actor.deleteEmbeddedDocuments("ActiveEffect", toDelete);
      result.deleted = toDelete.length;
    }
    if (toUpdate.length) {
      await actor.updateEmbeddedDocuments("ActiveEffect", toUpdate);
      result.updated = toUpdate.length;
    }
    if (toCreate.length) {
      await actor.createEmbeddedDocuments("ActiveEffect", toCreate);
      result.created = toCreate.length;
    }
    return result;
  }

  /**
   * Write an effect's changes only when they differ from what is stored.
   *
   * Every item-sheet save - including the silent submit-on-close of a sheet that was only looked
   * at - rebuilds the item's effect changes from the form and used to write them unconditionally.
   * Several of those writers disagree about the list's shape: some pass the PREPARED changes,
   * which carry the `priority` core derives, others build fresh ones without it. The stored list
   * therefore never settled, and careers, specializations and species wrote their inherent effect
   * twice on every close, forever. Each write re-prepares the owning actor and re-renders its
   * sheets on every client.
   *
   * Compared: key, type (V14 string, or the legacy numeric mode), value and phase. `priority` is
   * ignored - nothing in this system sets it; it only ever appears as core's derived default.
   * @param {ActiveEffect} effect
   * @param {object[]} changes   the complete desired change list
   * @returns {Promise<boolean>} whether an update was sent
   */
  static async updateEffectChanges(effect, changes) {
    if (!effect) return false;
    const stored = effect._source?.changes ?? effect._source?.system?.changes ?? [];
    if (ModifierHelpers._changesSignature(stored) === ModifierHelpers._changesSignature(changes)) return false;
    await effect.update({changes});
    return true;
  }

  /**
   * Order-sensitive fingerprint of a change list for updateEffectChanges. Reads `type` first so a
   * V14 change's deprecated `mode` getter (which warns on every read) is never touched; plain
   * change objects built by this system carry only `mode`, which is a real property.
   * @param {object[]} changes
   * @returns {string}
   */
  static _changesSignature(changes) {
    const MODE_TYPES = ["custom", "multiply", "add", "downgrade", "upgrade", "override"];
    return JSON.stringify((changes ?? []).map((change) => [
      change?.key ?? "",
      change?.type ?? MODE_TYPES[change?.mode] ?? String(change?.mode),
      String(change?.value ?? ""),
      change?.phase ?? "initial",
    ]));
  }

  static async applyActiveEffectOnUpdate(item, formData) {
    /**
     * Given an updateObject event, update active effects on the item being updated
     * @type {*|{}}
     */
    CONFIG.logger.debug("Updating active effects on item update");
    if (!Object.keys(formData).includes("data")) {
      CONFIG.logger.debug("Bailing on update as there was no form data");
      // no changes were made, bail
      return;
    }
    // remove deleted keys
    formData = foundry.utils.deepClone(formData);
    if (Object.keys(formData.data).includes("attributes")) {
      for (const attr of Object.keys(formData.data.attributes)) {
        if (attr.startsWith("-=attr")) {
          delete formData.data.attributes[attr];
        }
      }
    }
    // Handle the free-form attributes list
    const formAttrs = foundry.utils.expandObject(formData)?.data?.attributes || {};
    const attributes = formAttrs
    const existing = item.getEmbeddedCollection("ActiveEffect");
    const toDelete = [];
    const toCreate = [];

    // first update anything inherent to the item type (such as "brawn" on "species")
    const inherentEffectName = `(inherent)`;
    const inherentEffect = existing.find(e => e.name === inherentEffectName);
    let speciesChanges = null;
    if (inherentEffect && Object.keys(formData.data).includes("attributes")) {
      for (let k of Object.keys(formData.data.attributes)) {
        if (k.startsWith("attr")) {
          // inherent effects like "brawn" on "species" only - skip user-created active effects only
          continue;
        }

        const explodedMods = ModifierHelpers.explodeMod(
          formData.data.attributes[k].modtype,
          formData.data.attributes[k].mod,
          item.type
        );

        for (const curMod of explodedMods) {
          const modPath = ModifierHelpers.getModKeyPath(
            curMod['modType'],
            curMod['mod']
          );
          const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
          if (inherentEffectChangeIndex >= 0) {
            inherentEffect.changes[inherentEffectChangeIndex].value = formData.data.attributes[k].value;
          } else if (item.type === "species") {
            // A species built from scratch is created with an empty inherent effect (its
            // system.attributes are empty at creation), so the characteristic/threshold/soak
            // changes never exist to be updated. Create them here on first save instead of
            // silently dropping the value - otherwise the characteristics never apply and the
            // threshold-sync block below has no Brawn/Willpower change to read (which used to
            // throw and wipe the in-progress edits). Mirrors the create path in item-ffg.js.
            inherentEffect.changes.push({
              key: modPath,
              mode: AE_MODES.ADD,
              value: formData.data.attributes[k].value,
            });
          }
        }
      }
      // A species is written once, by the threshold block at the end, starting from a snapshot of
      // these edited changes. Writing here as well stored the raw Wounds/Strain first and the baked
      // thresholds a moment later: two writes per save, with owning actors briefly showing
      // thresholds short by the species' Brawn/Willpower on every client in between. It must be a
      // snapshot: the edits above are made on the prepared changes in place, and any embedded
      // write before the threshold block (the per-attribute updates below) resets the item from
      // its source, which would silently revert them.
      if (item.type === "species") speciesChanges = foundry.utils.deepClone(inherentEffect.changes);
      else await ModifierHelpers.updateEffectChanges(inherentEffect, inherentEffect.changes);
    }
    // some inherent effects are not in the `attribute` keyspace; make sure to get them as well
    if (inherentEffect && ["gear", "weapon", "armour"].includes(item.type)) {
      const explodedMods = ModifierHelpers.explodeMod(
        "Stat",
        "Encumbrance"
      );

      for (const curMod of explodedMods) {
        const modPath = ModifierHelpers.getModKeyPath(
          curMod['modType'],
          curMod['mod']
        );
        const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
        if (inherentEffectChangeIndex >= 0) {
          inherentEffect.changes[inherentEffectChangeIndex].value = formData.data.encumbrance.value;
        }
      }

      if (item.type === "armour") {
        let explodedMods = ModifierHelpers.explodeMod(
          "Stat",
          "Defence"
        );

        for (const curMod of explodedMods) {
          const modPath = ModifierHelpers.getModKeyPath(
            curMod['modType'],
            curMod['mod']
          );
          const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
          if (inherentEffectChangeIndex >= 0) {
            inherentEffect.changes[inherentEffectChangeIndex].value = formData.data.defence.value;
          }
        }

        explodedMods = ModifierHelpers.explodeMod(
          "Stat",
          "Soak"
        );

        for (const curMod of explodedMods) {
          const modPath = ModifierHelpers.getModKeyPath(
            curMod['modType'],
            curMod['mod']
          );
          const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
          if (inherentEffectChangeIndex >= 0) {
            inherentEffect.changes[inherentEffectChangeIndex].value = formData.data.soak.value;
          }
        }
      }
      await ModifierHelpers.updateEffectChanges(inherentEffect, inherentEffect.changes);
    } else if (inherentEffect && ["shipattachment"].includes(item.type)) {
      const explodedMods = ModifierHelpers.explodeMod(
        "Vehicle Stat",
        "Vehicle.Hardpoints"
      );

      for (const curMod of explodedMods) {
        const modPath = ModifierHelpers.getModKeyPath(
          curMod['modType'],
          curMod['mod']
        );
        const inherentEffectChangeIndex = inherentEffect.changes.findIndex(c => c.key === modPath);
        if (inherentEffectChangeIndex >= 0) {
          // hardpoints are _spent_, not _gained_
          inherentEffect.changes[inherentEffectChangeIndex].value = formData.data.hardpoints.value * -1;
        }
      }
      await ModifierHelpers.updateEffectChanges(inherentEffect, inherentEffect.changes);
    }


    // Remove attributes which are no longer used
    if (item.system?.attributes) {
      // iterate over existing attributes to remove them if they were deleted
      for (let k of Object.keys(item.system.attributes)) {
        const match = existing.find(i => i.name === k);
        if (!attributes.hasOwnProperty(k)) {
          attributes[`-=${k}`] = null;
          // delete the matching active effect
          if (match) {
            toDelete.push(match.id);
          }
        }
      }
    }

    // iterate over formdata attributes to add/update them if they were added
    if (formData.data?.attributes) {
      for (let k of Object.keys(formData.data.attributes)) {
        const match = existing.find(i => i.name === k);
        const explodedMods = ModifierHelpers.explodeMod(
          formData.data.attributes[k].modtype,
          formData.data.attributes[k].mod,
          item.type
        );

        const changes = [];
        for (const curMod of explodedMods) {
          changes.push({
            key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
            mode: AE_MODES.ADD,
            value: formData.data.attributes[k].value,
          });
        }

        // check if an active effect exists - create it if not, update it if it does
        if (match) {
          await ModifierHelpers.updateEffectChanges(match, changes);
        } else if (k.startsWith("attr")) {
          // user-created active effects only - skip inherent effects like "brawn" on "species"
          // new entry
          toCreate.push({
            name: k,
            changes: changes,
          });
        }
      }
    }

    // A new modifier on a weapon, armour or gear an actor holds follows the item's equip state, the
    // same as every effect already on it. Created enabled, it applied from an unequipped item until
    // the item was next equipped and unequipped. Only the new effects are set here: the state of
    // existing ones is left alone (the equip toggle owns it).
    if (toCreate.length && item.isEmbedded && item.actor && ["armour", "weapon", "gear"].includes(item.type)) {
      const equippable = item.system?.equippable;
      const equipped = !!equippable?.equipped && equippable?.carried !== false;
      for (const effect of toCreate) effect.disabled = !equipped;
    }

    const existingEffects = item.getEmbeddedCollection("ActiveEffect");
    const itemEffect = existingEffects.find(i => i.name === `(inherent)`);
    if (itemEffect && item.type === "species") {
      // update the wound and strain changes to match
      const newChanges = speciesChanges ?? foundry.utils.deepClone(itemEffect.changes);
      // Read Brawn/Willpower/Wounds/Strain defensively. The inherent change may be absent (a
      // species built from scratch whose inherent AE was created before any characteristics
      // existed), so fall back to the submitted form, then the stored attributes, then 0. Using
      // ?? (not ||) keeps a legitimate 0. This previously did `.find(...).value` unguarded, which
      // threw "Cannot read properties of undefined (reading 'value')" and wiped the edit.
      const newBrawn = parseInt(
        newChanges.find(ae => ae.key === "system.characteristics.Brawn.value")?.value
        ?? formData?.data?.attributes?.Brawn?.value
        ?? item.system?.attributes?.Brawn?.value,
        10
      ) || 0;
      const newWillpower = parseInt(
        newChanges.find(ae => ae.key === "system.characteristics.Willpower.value")?.value
        ?? formData?.data?.attributes?.Willpower?.value
        ?? item.system?.attributes?.Willpower?.value,
        10
      ) || 0;
      const wounds = parseInt(
        formData?.data?.attributes?.Wounds?.value ?? item.system?.attributes?.Wounds?.value,
        10
      ) || 0;
      const strain = parseInt(
        formData?.data?.attributes?.Strain?.value ?? item.system?.attributes?.Strain?.value,
        10
      ) || 0;

      for (const change of newChanges) {
        if (change.key === "system.stats.wounds.max") {
          change.value = wounds + newBrawn;
        } else if (change.key === "system.stats.strain.max") {
          change.value = strain + newWillpower;
        } else if (change.key === "system.stats.encumbrance.max") {
          // Species Brawn only - the flat +5 encumbrance baseline is derived on the actor
          // (ActorFFG#_seedEncumbranceThreshold), so baking it in here would double it.
          change.value = newBrawn;
        }
      }
      await ModifierHelpers.updateEffectChanges(itemEffect, newChanges);
    }

    if (toCreate.length) {
      await item.createEmbeddedDocuments("ActiveEffect", toCreate);
    }

    if (toDelete.length) {
      await item.deleteEmbeddedDocuments("ActiveEffect", toDelete);
    }

    CONFIG.logger.debug("applyActiveEffectOnUpdate", toCreate, toDelete);
  }
}
