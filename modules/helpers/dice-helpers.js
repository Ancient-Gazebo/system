import RollBuilderFFG from "../dice/roll-builder.js";
import ModifierHelpers from "../helpers/modifiers.js";
import ImportHelpers from "../importer/import-helpers.js";
import RollProfiles from "../helpers/roll-profiles.js";
import { getGroupSkillRank, isVehicleGroup } from "../helpers/minions.js";
import { additionalDefenseKind } from "../settings/defense-skills-settings.js";
import WeaponQualities, { bareQualityName } from "./weapon-qualities.js";
import RangeBands from "./range-bands.js";
import AttackModifiers from "./attack-modifiers.js";
import ShipDefense from "./ship-defense.js";
import OpposedCheck from "./opposed-check.js";
import AnimalCompanion from "./animal-companion.js";
import AttackMinimum from "./attack-minimum.js";
import { VEHICLE_STATUS, attackUpgradesAgainst, findStatusEffect } from "./status-effects.js";
import ImprovisedWeapons from "./improvised-weapons.js";
import CrewActions from "./crew-actions.js";
import TalentCombat from "./talent-combat.js";
import SpecialAmmo from "../integrations/special-ammo.js";
import SharedMemories from "./shared-memories.js";
import SpendResults from "./spend-results.js";
import { workingAttachments } from "./working-attachments.js";
import { characteristicDiceFields } from "../config/ffg-modifiers.js";

export default class DiceHelpers {
  /**
   * The dice a (skill, characteristic) pair contributes, merged with any pool the caller already
   * holds.
   *
   * This is the single implementation of the FFG pool formula - `max(rank, characteristic)` ability
   * dice, of which `min(rank, characteristic)` are upgraded to proficiency - plus the skill-scoped
   * modifier fields Active Effects write onto `system.skills.<skill>.*`. Every roll entry point used
   * to carry its own copy of it, and they had drifted.
   *
   * @param {object}  opts
   * @param {object}  opts.skill              the actor's skill entry (rank + skill-scoped modifiers)
   * @param {object}  opts.characteristic     the governing characteristic entry (`{value}`)
   * @param {?object} [opts.incoming]         a pool to merge into (the vehicle/crew path)
   * @param {number}  [opts.baseDifficulty]   difficulty before any skill modifiers
   * @param {number}  [opts.extraSetback]     setback from sources outside the skill (item status, defence)
   * @param {number}  [opts.extraDifficulty]  difficulty from sources outside the skill (item status)
   * @param {boolean} [opts.consumeUpgrades]  spend the pool's `upgrades` as ability upgrades
   * @param {boolean} [opts.applyDifficulty]  compute a difficulty side at all
   * @param {number}  [opts.minDifficulty]    the fewest difficulty dice (helpers/attack-minimum.js)
   * @param {?object} [opts.source]           modifier provenance, for the dice-pool tooltip
   * @returns {DicePoolFFG}
   */
  static buildSkillPool({
    skill,
    characteristic,
    incoming = null,
    baseDifficulty = 0,
    extraSetback = 0,
    extraDifficulty = 0,
    consumeUpgrades = true,
    applyDifficulty = true,
    minDifficulty = 0,
    source = null,
  }) {
    const n = (value) => Number(value) || 0;
    const inc = incoming ?? {};
    const rank = n(skill?.rank);
    const charValue = n(characteristic?.value);

    const poolData = {
      ability: Math.max(charValue, rank) + n(inc.ability),
      boost: n(skill?.boost) + n(inc.boost),
      setback: n(skill?.setback) + n(inc.setback) + n(extraSetback),
      remsetback: n(skill?.remsetback) + n(inc.remsetback),
      force: n(skill?.force) + n(inc.force),
      advantage: n(skill?.advantage) + n(inc.advantage),
      dark: n(skill?.dark) + n(inc.dark),
      light: n(skill?.light) + n(inc.light),
      failure: n(skill?.failure) + n(inc.failure),
      threat: n(skill?.threat) + n(inc.threat),
      success: n(skill?.success) + n(inc.success),
      triumph: n(skill?.triumph) + n(inc.triumph),
      despair: n(skill?.despair) + n(inc.despair),
      upgrades: n(skill?.upgrades) - n(skill?.downgradeAbility) + n(inc.upgrades),
      challenge: n(inc.challenge),
    };
    if (applyDifficulty) {
      poolData.difficulty = Math.max(
        0,
        n(baseDifficulty) + n(inc.difficulty) + n(extraDifficulty) + n(skill?.difficulty) - n(skill?.decreaseDifficulty)
      );
    }
    if (minDifficulty) poolData.minDifficulty = minDifficulty;
    if (source) poolData.source = source;

    const dicePool = new DicePoolFFG(poolData);
    dicePool.upgrade(Math.min(charValue, rank) + n(inc.proficiency) + (consumeUpgrades ? dicePool.upgrades : 0));
    if (applyDifficulty) {
      dicePool.upgradeDifficulty(n(skill?.upgradeDifficulty) - n(skill?.downgradeDifficulty));
    }
    return dicePool;
  }

  /**
   * Resolve which skill and characteristic a check actually rolls - honouring a per-roll override
   * from the roll dialog, or one stored on the weapon (see helpers/roll-profiles.js) - and assemble
   * the finished pool.
   *
   * Two things deliberately stay on the weapon's OWN skill rather than following an override:
   *
   *  - Defence dice. `getDefenseDice` decides ranged vs melee defence from the skill name, so
   *    rolling a blaster with Mechanics would otherwise silently drop the target's ranged defence.
   *  - Damage. Not touched here at all; `Actor#_applyCharacteristicDamage` keeps adding the weapon's
   *    own `system.characteristic.value`, whatever the check is rolled with.
   *
   * Skill-scoped Active Effects (`system.skills.<skill>.boost` and friends) DO follow the override,
   * because they are read off whichever skill entry is resolved here - if the character is rolling
   * Mechanics, they get Mechanics' modifiers. Martial Prowess and Shared Memories are the exception:
   * their checks count as the weapon's own (`countsAs`) and take only the other skill's rank.
   *
   * @param {object} opts
   * @param {object} opts.actorData        the actor's `system` data (or a sheet getData()'s `data`)
   * @param {Item}   [opts.item]           the item being rolled, if any
   * @param {?string} [opts.baseSkillKey]  the skill the roll started from, for non-item rolls
   * @param {?object} [opts.overrides]     `{skill, characteristic}` chosen for this roll only
   * @param {?Actor} [opts.attacker]       whoever makes the attack, for a check with no item behind it
   * @returns {Promise<{dicePool: DicePoolFFG, profile: object, skill: object, characteristic: object, label: string}>}
   */
  static async assemblePool({
    actorData,
    item = null,
    baseSkillKey = null,
    overrides = null,
    baseDifficulty = 0,
    extraSetback = 0,
    extraBoost = 0,
    extraAdvantage = 0,
    extraDifficulty = 0,
    difficultyUpgrades = 0,
    upgradeType = null,
    incoming = null,
    consumeUpgrades = true,
    talentExtras = null,
    attacker = null,
  }) {
    const profile = RollProfiles.resolve(actorData, item, overrides, baseSkillKey);
    let skill = actorData?.skills?.[profile.skill] ?? (await this.buildFallbackSkill(actorData, profile.skill));
    // Martial Prowess and Shared Memories: the swapped skill's rank with the original skill's dice
    // (helpers/martial-prowess.js, helpers/shared-memories.js)
    const countsAs = overrides?.countsAs ?? SharedMemories.countsAs(actorData, profile.skill, item);
    const original = countsAs ? actorData?.skills?.[countsAs] : null;
    if (original) {
      skill = { ...original, rank: skill.rank, characteristic: skill.characteristic, label: skill.label };
      profile.countsAs = countsAs;
    }
    const characteristic = actorData?.characteristics?.[profile.characteristic] ?? { value: 0 };
    // getWeaponStatus/getDefenseDice/getModifiers all key off `type`; a plain skill row has no item.
    const itemData = item ?? { type: "skill" };

    // Defence is a property of how the weapon is USED, not of the skill it is rolled with: keep it
    // on the weapon's own skill so an override cannot silently discard the target's defence.
    const defenseDice = this.getDefenseDice({ value: profile.baseSkill ?? profile.skill }, itemData);

    let dicePool = this.buildSkillPool({
      skill,
      characteristic,
      incoming,
      baseDifficulty,
      // Precise Aim (helpers/talent-combat.js) lowers the defence counted
      extraSetback: extraSetback + Math.max(0, defenseDice - (Number(talentExtras?.defence) || 0)),
      // Cumbersome (and Unwieldy) is a property of who is holding the weapon, so it belongs with the pool rather
      // than on the quality item: it has to be re-derived whenever the pool is.
      extraDifficulty: extraDifficulty + WeaponQualities.handlingPenalty(item, actorData),
      consumeUpgrades,
      // a weapon, or a skill set to face defence rolled from a sheet: a tool's own check (a roll request) names no attacker
      minDifficulty: !item && !attacker ? 0 : AttackMinimum.forAttack(this.attackKind({ value: profile.baseSkill ?? profile.skill }, itemData), attacker ?? item?.actor),
    });

    // an opponent's ranks (helpers/opposed-check.js)
    if (difficultyUpgrades) dicePool.upgradeDifficulty(difficultyUpgrades);
    // boost from the situation (a prone target, see helpers/attack-modifiers.js)
    if (extraBoost) dicePool.boost += extraBoost;

    if (upgradeType === "ability") {
      dicePool.upgrade();
    } else if (upgradeType === "difficulty") {
      dicePool.upgradeDifficulty();
    }

    dicePool = new DicePoolFFG(await this.getModifiers(dicePool, itemData));
    // the loaded special ammo's skill-scoped modifiers (its pool modifiers came with getModifiers)
    dicePool = SpecialAmmo.applySkills(dicePool, profile.countsAs ?? profile.skill, item, (pool, skillName, carrier) => this.applySkillModifiers(pool, skillName, carrier, skill?.characteristic ?? null));
    // an improvised weapon's automatic threat (helpers/improvised-weapons.js), re-derived with the pool
    if (ImprovisedWeapons.addsThreat(item)) dicePool.threat += 1;
    // automatic advantage from the situation (Design Flaw against droids, helpers/talent-automation.js)
    if (extraAdvantage) dicePool.advantage += extraAdvantage;
    // The target's attack-upgrade statuses, once every difficulty die is in. Kept on the weapon's
    // own skill for the same reason as defence.
    dicePool.upgradeDifficulty(this.getDefenseUpgrades({ value: profile.baseSkill ?? profile.skill }, itemData));
    // a vehicle that is Staying on Target makes its attacks, and draws the attacks at it, with an upgrade
    dicePool.upgrade(this.getAbilityUpgrades({ value: profile.baseSkill ?? profile.skill }, itemData));
    // the talents around the check: Tactical Dodge, Coordination Dodge, Hot Swap, Nobody's Fool, ...
    TalentCombat.applyExtras(dicePool, talentExtras);

    return { dicePool, profile, skill, characteristic, label: skill.label };
  }

  /**
   * A zeroed skill entry for a skill the actor does not carry (an adversary rolling a skill outside
   * its list, a renamed skill theme). Labelled from the active skill theme where possible.
   * @param {object} actorData
   * @param {string} skillName
   */
  static async buildFallbackSkill(actorData, skillName) {
    let skills;
    const theme = await game.settings.get("starwarsffg", "skilltheme");
    try {
      skills = JSON.parse(JSON.stringify(CONFIG.FFG.alternateskilllists.find((list) => list.id === theme).skills));
    } catch (err) {
      // if we run into an error use the default starwars skill set
      skills = JSON.parse(JSON.stringify(CONFIG.FFG.alternateskilllists.find((list) => list.id === "starwars").skills));
      CONFIG.logger.warn(`Unable to load skill theme ${theme}, defaulting to starwars skill theme`, err);
    }

    const skillData = skills?.[skillName] ?? actorData?.[skillName];

    return {
      rank: 0,
      characteristic: "",
      boost: 0,
      setback: 0,
      force: 0,
      advantage: 0,
      dark: 0,
      light: 0,
      failure: 0,
      threat: 0,
      success: 0,
      triumph: 0,
      despair: 0,
      remsetback: 0,
      upgrades: 0,
      label: skillData?.label ? game.i18n.localize(skillData.label) : game.i18n.localize(skillName),
      source: {},
    };
  }

  static async rollSkill(obj, event, type, flavorText, sound) {
    // Resolve the clicked row by walking UP from the element the handler is bound to, rather than
    // by counting a fixed number of parentElement hops from event.target. Weapon rows nest a
    // second `.roll-button` (the item icon) inside the `.roll-button` wrapper and BOTH are bound,
    // so event.target sat at one of two different depths depending on where inside the button the
    // pointer landed: the icon itself, or the wrapper - its 5px right margin, and the strip above
    // and below the 24px icon in lists whose `.item-name` stretches instead of centring. Only the
    // icon put the `<li class="item">` at `row.parentElement`; a click on the wrapper resolved one
    // level higher (the `<ul>`), the item lookup below silently found nothing, and the weapon
    // attack went out as a bare skill check - no weapon name, damage or crit on the card. This is
    // read synchronously, before the first await, because jQuery only keeps `currentTarget` set
    // for the duration of its dispatch.
    const origin = event.currentTarget ?? event.target;
    const itemRow = origin?.closest?.(".item[data-item-id]") ?? null;
    const abilityRow = origin?.closest?.("[data-ability]") ?? null;
    const skillName = abilityRow?.dataset?.ability ?? itemRow?.dataset?.ability;

    const data = await obj.getData();
    const actor = game.actors.get(data.actor._id);

    // Determine if this roll is triggered by an item.
    let item;
    if (itemRow) {
      const itemID = itemRow.dataset["itemId"];
      // Unlinked tokens carry their own item collection; linked ones read from the world actor.
      item = obj.actor.token === null ? actor?.items?.get(itemID) : obj.actor.token.actor.items.get(itemID);
    }

    if (SpecialAmmo.refuse(item)) return;

    const status = this.getWeaponStatus(item ?? { type: "skill" });
    // getWeaponStatus returns null when the item is too damaged to use (Major); abort the
    // roll (the notification was already shown) rather than dereferencing undefined.
    if (!status) return;

    // TODO: Get weapon specific modifiers from itemmodifiers and itemattachments

    // A weapon attack with a target set starts at the difficulty of the range measured to it (the
    // sheet's own actor: a token actor for an unlinked token); otherwise Average.
    const range = RangeBands.attack(obj.actor ?? actor, item);
    // What the map says about the attack beyond range (engaged, prone, concealment, size), and a ship
    // weapon fired without a crew member set up: its difficulty from the silhouettes.
    const ship = item?.type === "shipweapon" ? AttackModifiers.ship(obj.actor ?? actor) : null;
    const situation = AttackModifiers.personal(obj.actor ?? actor, item, { base: ship?.difficulty ?? range?.difficulty ?? 2 });
    const startDifficulty = Math.max(0, (ship?.difficulty ?? range?.difficulty ?? 2) + (situation?.difficulty ?? 0));
    // Do No Harm on a target, and what the talents around the check do (helpers/talent-combat.js)
    if (!(await TalentCombat.mayAttack(obj.actor ?? actor, item, skillName))) return;
    // a weapon already in hand: its first attack is when Shared Memories may start (helpers/shared-memories.js)
    await SharedMemories.offer(obj.actor ?? actor, item);
    // the turn's slot may be unclaimed: a passed-on boost still waits for this roller (helpers/spend-results.js)
    await SpendResults.handOver(obj.actor ?? actor);
    const talentExtras = TalentCombat.situation(obj.actor ?? actor, item, skillName);

    // the target's skill in place of the set difficulty (helpers/opposed-check.js)
    const opposed = OpposedCheck.start(obj.actor ?? actor, item);
    // Re-assembled from scratch whenever the roll dialog's skill/characteristic dropdowns change, so
    // the dice shown are always the dice that pair would really roll rather than a patched-up delta.
    const assemble = async (overrides) => {
      const start = OpposedCheck.dice(opposed, overrides?.skill ?? skillName, startDifficulty); // default average
      return this.assemblePool({
        actorData: data.data,
        item,
        baseSkillKey: skillName,
        overrides,
        baseDifficulty: start.difficulty,
        difficultyUpgrades: start.upgrades,
        extraDifficulty: status.difficulty,
        extraSetback: status.setback + (situation?.setback ?? 0),
        extraBoost: situation?.boost ?? 0,
        extraAdvantage: situation?.advantage ?? 0,
        upgradeType: type,
        talentExtras,
        attacker: obj.actor ?? actor,
      });
    };

    const rolled = await assemble(null);
    const itemData = item || { name: game.i18n.localize(rolled.label), type: "skill" };

    await this.displayRollDialog(
      data,
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${game.i18n.localize(rolled.label)}`,
      rolled.label,
      itemData,
      flavorText,
      sound,
      { profile: this.buildProfileOptions(data.data, item, rolled, assemble), rangeNotice: AttackModifiers.mergeNotices(range, ship, situation, TalentCombat.notice(talentExtras)), attackOptions: situation?.options ?? [], talentCombat: talentExtras, attackSkill: skillName, opposed }
    );
  }

  /**
   * The context the roll dialog needs to offer (and re-apply) a skill/characteristic swap.
   * Returns null when there is nothing to swap between.
   *
   * @param {object} actorData
   * @param {?Item} item
   * @param {object} rolled    the result of the initial {@link assemblePool}
   * @param {Function} rebuild `async (overrides) => assemblePool(...)`
   */
  static buildProfileOptions(actorData, item, rolled, rebuild) {
    if (!actorData?.skills || !Object.keys(actorData.skills).length) return null;
    const stored = RollProfiles.getOverride(item) ?? {};
    return {
      rebuild,
      item: item ?? null,
      // Storing a per-weapon override only makes sense for a real, owned weapon: those are the
      // rows that carry a roll button, and the only ones the stored override is ever read back for.
      canStore: Boolean(item?.setFlag) && ["weapon", "shipweapon"].includes(item.type),
      baseSkillKey: rolled.profile.baseSkill,
      // the skill entry the pool was built from, which the dialog keeps following (RollBuilderFFG#_syncSkillDice)
      skillKey: rolled.profile.countsAs ?? rolled.profile.skill,
      countsAs: rolled.profile.countsAs ?? null,
      selectedSkill: stored.skill ?? "",
      selectedCharacteristic: stored.characteristic ?? "",
      // Open the control by default when a substitution is already in force, so it is never in
      // effect while hidden behind a collapsed summary.
      expanded: Boolean(stored.skill || stored.characteristic),
      skills: RollProfiles.skillChoices(actorData, stored.skill ?? null),
      characteristics: RollProfiles.characteristicChoices(stored.characteristic ?? null),
      // Saved profiles are offered here as well as in the editor, so a lightsaber form (or any other
      // pair used often enough to be worth naming) is one click away at roll time.
      profiles: RollProfiles.getProfiles(item).map((profile) => ({
        id: profile.id,
        label: profile.label,
        skill: profile.skill ?? "",
        characteristic: profile.characteristic ?? "",
        summary: RollProfiles.profileSummary(actorData, profile),
      })),
      defaultSkillLabel: game.i18n.format("SWFFG.RollProfile.DefaultSkill", {
        skill: RollProfiles.skillLabel(actorData, rolled.profile.baseSkill),
      }),
      defaultCharacteristicLabel: game.i18n.format("SWFFG.RollProfile.DefaultCharacteristic", {
        characteristic: RollProfiles.characteristicLabel(rolled.profile.characteristic),
      }),
      actorData,
    };
  }

  /**
   * What kind of attack a roll is, as the target's defence sees it.
   * @param {object} skill     `{value}`: the skill's key or name
   * @param {?object} itemData the item rolled
   * @returns {?("ranged"|"melee"|"other")} null when the roll is not an attack; "other" for a weapon
   *                                        rolled with a skill that is neither ranged nor melee
   */
  static attackKind(skill, itemData) {
    // Normalise the skill identifier so both skillsets resolve the same way regardless of
    // how the ranged skills are spelled: Star Wars uses "Ranged: Light" / "Ranged: Heavy"
    // while GOCK uses "Ranged-Light" / "Ranged-Heavy". Stripping all non-alphanumerics and
    // lowercasing collapses those (and any spacing variant) to a single canonical key.
    const normalize = (v) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const key = normalize(skill?.value);
    const kind = ["rangedlight", "rangedheavy", "gunnery"].includes(key) ? "ranged" : ["melee", "brawl", "lightsaber"].includes(key) ? "melee" : null;
    // Skills the GM has opted in as attacks (Configure Settings -> Additional Defence Skills): a
    // Force power skill, a custom combat skill, a renamed one in another skill theme. These face
    // defence whenever they are rolled at a target, with or without a weapon behind the roll.
    const configured = kind ? null : additionalDefenseKind(skill?.value);
    if (configured) return configured;
    // `shipweapon` counts as a weapon here: a vehicle weapon fired at a personal-scale target
    // still faces that target's ranged defence. Omitting it meant gunnery attacks silently
    // ignored defence while the equivalent personal attack applied it.
    const weapon = itemData?.type === "weapon" || itemData?.type === "shipweapon" || itemData?.metaData?.tags?.includes("weapon");
    return weapon ? kind ?? "other" : null;
  }

  static getDefenseDice(skill, itemData){
    let defenseDice = 0;
    if (game.settings.get("starwarsffg", "useDefense")) {
      const kind = this.attackKind(skill, itemData);
      if (kind === "ranged" || kind === "melee") {
        for (const target of game.user.targets) {
          // a vehicle's defense zones (helpers/ship-defense.js); a ship is never its own target
          if (target?.actor?.type === "vehicle") {
            if (target.actor.uuid !== itemData?.actor?.uuid) defenseDice = Math.max(defenseDice, ShipDefense.dice(target.actor));
            continue;
          }
          const defence = target?.actor?.system?.stats?.defence;
          if (!defence) continue;
          defenseDice = Math.max(defenseDice, (Number(defence[kind]) || 0) + AnimalCompanion.defence(target.actor, target));
        }
      }
    }
    return defenseDice;
  }

  /**
   * Difficulty upgrades the targets' attack-upgrade statuses put on an attack (Upgrade Incoming
   * Ranged / Melee / All Attacks, one upgrade per stack - see helpers/status-effects.js). Read off
   * the targets like defence, but not behind the Use Defense setting: these are statuses someone put
   * on deliberately, not stats. With several targets, the most any one of them gives.
   * @returns {number}
   */
  static getDefenseUpgrades(skill, itemData) {
    const kind = this.attackKind(skill, itemData);
    if (!kind) return 0;
    let upgrades = 0;
    for (const target of game.user.targets ?? []) {
      upgrades = Math.max(upgrades, attackUpgradesAgainst(target?.actor, kind));
    }
    return upgrades + this.vehicleManeuvers(itemData).difficulty;
  }

  /**
   * Ability upgrades an attack gets from starship maneuvers (Stay on Target, by the attacking vehicle
   * or by the vehicle attacked).
   * @returns {number}
   */
  static getAbilityUpgrades(skill, itemData) {
    if (!this.attackKind(skill, itemData)) return 0;
    return this.vehicleManeuvers(itemData).ability;
  }

  /**
   * What the starship maneuvers of the attacking vehicle and of the targets do to an attack (Vehicle
   * Pilot, apps/vehicle-pilot.js):
   *   Evasive Maneuvers  upgrades the difficulty of attacks at the vehicle and of its own attacks once;
   *   Stay on Target     upgrades the ability of attacks at the vehicle and of its own attacks once;
   *   Gained the Advantage: the attacking vehicle ignores its own Evasive Maneuvers and its opponent's.
   * @param {?object} itemData  the weapon; its owner is the attacker
   * @returns {{difficulty: number, ability: number}}
   */
  static vehicleManeuvers(itemData) {
    const out = { difficulty: 0, ability: 0 };
    try {
      const attacker = itemData?.actor ?? (itemData?.parent instanceof Actor ? itemData.parent : null);
      const advantage = attacker ? findStatusEffect(attacker, VEHICLE_STATUS.gainedAdvantage) : null;
      const over = advantage?.flags?.starwarsffg?.advantageOver ?? null;
      if (attacker?.type === "vehicle") {
        if (findStatusEffect(attacker, VEHICLE_STATUS.evasive) && !advantage) out.difficulty += 1;
        if (findStatusEffect(attacker, VEHICLE_STATUS.stayOnTarget)) out.ability += 1;
      }
      let evasive = 0;
      let stay = 0;
      for (const target of game.user.targets ?? []) {
        const actor = target?.actor;
        if (!actor || actor === attacker) continue;
        const ignored = !!advantage && (!over || over === actor.uuid || over === target.document?.uuid);
        if (findStatusEffect(actor, VEHICLE_STATUS.evasive) && !ignored) evasive = 1;
        if (findStatusEffect(actor, VEHICLE_STATUS.stayOnTarget)) stay = 1;
      }
      out.difficulty += evasive;
      out.ability += stay;
    } catch (err) {
      CONFIG.logger?.warn?.("Could not read starship maneuvers for an attack", err);
    }
    return out;
  }

  static async displayRollDialog(data, dicePool, description, skillName, item, flavorText, sound, options = {}) {
    return new RollBuilderFFG(data, dicePool, description, skillName, item, flavorText, sound, options).render(true);
  }

  static async addSkillDicePool(data, elem) {
    const skillName = elem.dataset["ability"];
    if (data.data.skills[skillName]) {
      const skill = data.data.skills[skillName];
      const characteristic = data.data.characteristics[skill.characteristic];

      // The hover preview shows the ability side only - no difficulty is involved - so the shared
      // builder is asked to skip the difficulty side entirely rather than inventing one.
      const dicePool = this.buildSkillPool({
        skill,
        characteristic,
        applyDifficulty: false,
        source: {
          skill: skill?.ranksource?.length ? skill.ranksource : [],
          boost: skill?.boostsource?.length ? skill.boostsource : [],
          remsetback: skill?.remsetbacksource?.length ? skill.remsetbacksource : [],
          setback: skill?.setbacksource?.length ? skill.setbacksource : [],
          advantage: skill?.advantagesource?.length ? skill.advantagesource : [],
          dark: skill?.darksource?.length ? skill.darksource : [],
          light: skill?.lightsource?.length ? skill.lightsource : [],
          failure: skill?.failuresource?.length ? skill.failuresource : [],
          threat: skill?.threatsource?.length ? skill.threatsource : [],
          success: skill?.successsource?.length ? skill.successsource : [],
          triumph: skill?.triumphsource?.length ? skill.triumphsource : [],
          despair: skill?.despairsource?.length ? skill.despairsource : [],
          upgrades: skill?.upgradessource?.length ? skill.upgradessource : [],
        },
      });

      const rollButton = elem.querySelector(".roll-button");
      dicePool.renderPreview(rollButton);
    }
  }

  // `options` go to the roll dialog as they are (its `onRolled`: apps/gm-destiny.js).
  static async rollItem(itemId, actorId, flavorText, sound, options = {}) {
    // An Actor may be passed in place of its id: an unlinked token's actor is not in game.actors,
    // so it cannot be reached by id at all.
    const actor = actorId instanceof Actor ? actorId : game.actors.get(actorId);
    const item = actor?.items.get(itemId);
    // a hotbar macro can outlive the actor or the weapon it was made for
    if (!item) return void ui.notifications.warn(game.i18n.localize("SWFFG.Notifications.ItemMissing"));
    if (SpecialAmmo.refuse(item)) return;
    const actorSheet = await actor.sheet.getData();
    if (item.isOwner) await item.setFlag("starwarsffg", "uuid", item.uuid);

    const status = this.getWeaponStatus(item);
    // getWeaponStatus returns null when the item is too damaged to use (Major); abort the
    // roll (the notification was already shown) rather than dereferencing undefined.
    if (!status) return;

    // the measured range's difficulty when a target is set (see rollSkill)
    const range = RangeBands.attack(actor, item);
    const situation = AttackModifiers.personal(actor, item, { base: range?.difficulty ?? 2 });
    if (!(await TalentCombat.mayAttack(actor, item))) return;
    await SharedMemories.offer(actor, item);
    // the turn's slot may be unclaimed: a passed-on boost still waits for this roller (helpers/spend-results.js)
    await SpendResults.handOver(actor);
    const talentExtras = TalentCombat.situation(actor, item, null);

    const assemble = async (overrides) =>
      this.assemblePool({
        actorData: actor.system,
        item,
        overrides,
        baseDifficulty: Math.max(0, (range?.difficulty ?? 2) + (situation?.difficulty ?? 0)), // default average
        extraDifficulty: status.difficulty,
        extraSetback: status.setback + (situation?.setback ?? 0),
        extraBoost: situation?.boost ?? 0,
        extraAdvantage: situation?.advantage ?? 0,
        talentExtras,
      });

    const rolled = await assemble(null);

    this.displayRollDialog(
      actorSheet,
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${game.i18n.localize(rolled.label)}`,
      rolled.label,
      item,
      flavorText,
      sound,
      { profile: this.buildProfileOptions(actor.system, item, rolled, assemble), rangeNotice: AttackModifiers.mergeNotices(range, situation, TalentCombat.notice(talentExtras)), attackOptions: situation?.options ?? [], talentCombat: talentExtras, ...options }
    );
  }

  // Takes a skill object, characteristic object, difficulty number and ActorSheetFFG.getData() object and creates the appropriate roll dialog.
  static async rollSkillDirect(skill, characteristic, difficulty, sheet, flavorText, sound) {
    const dicePool = this.buildSkillPool({
      skill,
      characteristic,
      baseDifficulty: difficulty,
    });

    this.displayRollDialog(sheet, dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${skill.label}`, skill.label, { name: game.i18n.localize(skill.label), type: "skill" }, flavorText, sound);
  }

  static getWeaponStatus(item) {
    let setback = 0;
    let difficulty = 0;

    // shut down by an Ion hit (helpers/ion.js) until it is repaired or the encounter ends
    if (item?.type === "weapon" && item.flags?.starwarsffg?.ionDisabled) {
      let ionOn = false;
      try {
        ionOn = game.settings.get("starwarsffg", "enableIonRules");
      } catch (err) {
        ionOn = false;
      }
      if (ionOn) {
        ui.notifications.error(game.i18n.format("SWFFG.Ion.Errors.WeaponDown", { item: item.name }));
        return null;
      }
    }

    // a ship weapon a slicer shut down (helpers/crew-actions.js)
    const sliced = CrewActions.weaponDown(item);
    if (sliced) {
      ui.notifications.error(sliced);
      return null;
    }

    // an improvised weapon that broke (helpers/improvised-weapons.js)
    if (ImprovisedWeapons.isBroken(item)) {
      ui.notifications.error(game.i18n.format("SWFFG.ImprovisedWeapon.Errors.Broken", { item: item.name }));
      return null;
    }

    if ((item.type === "weapon" || item.type === "shipweapon" ) && item?.system?.status && item.system.status !== "None") {
      const status = CONFIG.FFG.itemstatus[item.system.status]?.attributes.find((i) => i.mod === "Setback");

      if (!status) {
        CONFIG.logger.warn(`Unknown item status "${item.system.status}" on ${item.name}`);
      } else if (status.value < 99) {
        if (status.value === 1) {
          setback = status.value;
        } else {
          difficulty = 1;
        }
      } else {
        ui.notifications.error(`${item.name} ${game.i18n.localize("SWFFG.ItemTooDamagedToUse")} (${game.i18n.localize(CONFIG.FFG.itemstatus[item.system.status].label)}).`);
        // Signal "too damaged to use" to callers, which must abort the roll. Returning
        // null (rather than a status object) is what blocks the roll; callers guard on it.
        return null;
      }
    }

    return { setback, difficulty };
  }

  static async getModifiers(dicePool, item) {
    if (item.type === "weapon" || item.type === "shipweapon") {
      dicePool = await ModifierHelpers.getDicePoolModifiers(dicePool, item, []);
      // qualities the loaded ammo replaces (a grenade's own Blast, Accurate, ...) are the ammo's to add
      const replaced = SpecialAmmo.replacedQualityNames(item);
      const kept = (modifier) => !replaced.size || !replaced.has(bareQualityName(modifier?.name));

      if (item?.system?.itemattachment) {
        await ImportHelpers.asyncForEach(workingAttachments(item), async (attachment) => {
          //get base mods and additional mods totals
          dicePool = await ModifierHelpers.getDicePoolModifiers(dicePool, attachment, []);
          const activeModifiers = (attachment.system?.itemmodifier ?? []).filter((i) => i.system?.active && kept(i));
          await ImportHelpers.asyncForEach(activeModifiers, async (modifier) => {
            dicePool = await ModifierHelpers.getDicePoolModifiers(dicePool, modifier, []);
          });
        });
      }
      if (item?.system?.itemmodifier) {
        // a quality switched off on the weapon itself (Delicate Circuits while damaged, helpers/item-damage.js) adds nothing
        const on = (modifier) => modifier?.system?.active !== false;
        await ImportHelpers.asyncForEach(item.system.itemmodifier.filter((m) => kept(m) && on(m)), async (modifier) => {
          dicePool = await ModifierHelpers.getDicePoolModifiers(dicePool, modifier, []);
        });
      }
      // the special ammo loaded in it acts like a quality installed on it (integrations/special-ammo.js)
      dicePool = await SpecialAmmo.applyToPool(dicePool, item);
    }

    return dicePool;
  }

  /**
   * Apply skill-targeted modifiers (e.g. "Skill Add Upgrade" -> Gunnery, "Skill Boost" -> Gunnery)
   * carried by a modifier-bearing item (weapon, ship weapon, or ship attachment) and its modifications
   * /attachments to the dice pool, when the modifier's target skill matches the skill being rolled.
   *
   * Characters receive these because the modifier is written onto the actor as an Active Effect on
   * `system.skills.<skill>.*`, which `get_dice_pool` then reads. A vehicle's attachments can't write
   * onto a separate gunner actor, so for vehicle/crew rolls we gather them directly here. Mirrors the
   * traversal (and the active/equipped conventions) used by `getModifiers`.
   *
   * @param {DicePoolFFG} dicePool the pool to mutate
   * @param {string} skillName the skill being rolled (e.g. "Gunnery")
   * @param {object} item a weapon/shipweapon/shipattachment-shaped item carrying modifiers
   * @param {?string} [characteristic] the characteristic the skill is rolled with, for the modifiers that
   *   cover every skill of one; the skill list's own when not given
   * @returns {DicePoolFFG} the same pool, mutated
   */
  static applySkillModifiers(dicePool, skillName, item, characteristic = null) {
    if (!item?.system || !skillName) return dicePool;
    const targetKey = convert_skill_name(skillName) || skillName;
    const targetCharacteristic = characteristic ?? CONFIG.FFG.skills?.[targetKey]?.characteristic;

    // skill modtype -> dice pool field it adds to (Skill Add Upgrade is handled specially below)
    const SKILL_DELTA = {
      "Skill Boost": "boost",
      "Skill Setback": "setback",
      "Skill Remove Setback": "remsetback",
      "Skill Add Advantage": "advantage",
      "Skill Add Success": "success",
      "Skill Add Threat": "threat",
      "Skill Add Failure": "failure",
      "Skill Add Triumph": "triumph",
      "Skill Add Despair": "despair",
      "Skill Add Dark": "dark",
      "Skill Add Light": "light",
    };

    const applyAttrs = (attributes) => {
      for (const attr of Object.values(attributes ?? {})) {
        if (!attr || attr.modtype === undefined) continue;
        // a modifier on every skill of a characteristic: attr.mod is the characteristic
        const field = characteristicDiceFields[attr.modtype];
        if (field) {
          const amount = parseInt(attr.value, 10);
          if (!targetCharacteristic || attr.mod !== targetCharacteristic || !amount) continue;
          if (field === "upgrades") dicePool.upgrade(amount);
          else if (field === "downgradeAbility") dicePool.upgrade(-amount);
          else dicePool[field] += amount;
          continue;
        }
        // attr.mod holds the target skill key for skill modtypes; normalise both sides before comparing
        const attrSkill = convert_skill_name(attr.mod) || attr.mod;
        if (attrSkill !== targetKey) continue;
        const value = parseInt(attr.value, 10);
        if (!Number.isFinite(value) || value === 0) continue;
        if (attr.modtype === "Skill Add Upgrade") {
          dicePool.upgrade(value);
        } else if (["Skill Add Downgrade", "Skill Downgrade Ability"].includes(attr.modtype)) {
          dicePool.upgrade(-value);
        } else if (attr.modtype === "Skill Decrease Difficulty") {
          dicePool.difficulty = Math.max(0, dicePool.difficulty - value);
        } else if (Object.keys(SKILL_DELTA).includes(attr.modtype)) {
          dicePool[SKILL_DELTA[attr.modtype]] += value;
        }
      }
    };

    // a modification is applied unless it is explicitly flagged inactive (matches getCalculatedValueFromItems)
    const isActive = (m) => !(m?.system && Object.keys(m.system).includes("active") && m.system.active === false);

    // the item's own base modifiers
    applyAttrs(item.system.attributes);
    // optional modifications installed directly on the item
    for (const modifier of item.system.itemmodifier ?? []) {
      if (isActive(modifier)) applyAttrs(modifier?.system?.attributes);
    }
    // attachments and their active optional modifications
    for (const attachment of workingAttachments(item)) {
      applyAttrs(attachment?.system?.attributes);
      for (const modifier of attachment?.system?.itemmodifier ?? []) {
        if (isActive(modifier)) applyAttrs(modifier?.system?.attributes);
      }
    }
    return dicePool;
  }
}

/**
 * Helper function to build a dice pool
 * @param actor_id ID of the actor making the check
 * @param skill_name name of the string of the skill
 * @param incoming_roll existing dice, e.g. difficulty dice
 * @param item optional weapon being rolled; a skill/characteristic override stored on it is honoured
 * @returns {DicePoolFFG}
 */
export function get_dice_pool(actor_id, skill_name, incoming_roll, item = null, vehicle = null) {
  const actor = game.actors.get(actor_id);
  let parsed_skill_name = convert_skill_name(skill_name);
  // a caller that already holds the actor's skill key (buildPilotRoll) is taken at its word when the
  // label lookup finds nothing the actor has: a custom skill list's labels need not match its keys
  if (!actor?.system?.skills?.[parsed_skill_name] && actor?.system?.skills?.[skill_name]) parsed_skill_name = skill_name;
  // A stored override names its skill by key already, so it is used as-is; otherwise fall back to
  // the caller's (localized or raw) skill name, resolved through convert_skill_name as before.
  const override = RollProfiles.getOverride(item);
  const resolved_skill_name = override?.skill ?? parsed_skill_name;
  let skill = actor?.system?.skills?.[resolved_skill_name];
  // Minion crew of a vehicle minion group are the same minion group as its ships, and a pilot whose
  // ship is destroyed or disabled can no longer contribute. Group skills therefore rank off the
  // formation's operational ships (`vehicle`, the crewed actor), not the minion actor's own count.
  if (skill?.groupskill && actor?.type === "minion" && isVehicleGroup(vehicle)) {
    skill = { ...skill, rank: getGroupSkillRank(vehicle.system.group.operational) };
  }
  const characteristic = skill
    ? actor?.system?.characteristics?.[override?.characteristic ?? skill.characteristic]
    : undefined;

  // If the skill or its characteristic can't be resolved (e.g. a vehicle weapon with no
  // skill set, or an unknown skill name), degrade gracefully to the incoming pool instead
  // of throwing, so the roll dialog still opens and the user can adjust dice manually.
  if (!skill || !characteristic) {
    CONFIG.logger?.warn?.(`get_dice_pool: unresolved skill '${skill_name}' (parsed '${resolved_skill_name}') or its characteristic for '${actor?.name}'; using unmodified pool.`);
    return new DicePoolFFG(incoming_roll);
  }

  // consumeUpgrades is off here alone: this path has never spent the skill's own "Skill Add
  // Upgrade" total as ability upgrades (the crew/vehicle callers apply weapon-borne upgrades
  // themselves via applySkillModifiers), and turning it on would silently change every vehicle
  // roll. The field is still carried on the pool, exactly as before.
  const pool = DiceHelpers.buildSkillPool({
    skill,
    characteristic,
    incoming: incoming_roll,
    consumeUpgrades: false,
  });
  // A status's upgrades are the exception: Upgrade (Next Check) / (This Combat) on a gunner were
  // used up by the roll without ever reaching it.
  pool.upgrade(statusSkillUpgrades(actor, resolved_skill_name));
  return pool;
}

/**
 * The ability upgrades (less downgrades) a skill gets from the actor's statuses alone - not from
 * talents, gear or other modifiers. Each status counts once per stack (ActiveEffectFFG#getStackCount).
 * @param {?Actor} actor
 * @param {string} skillKey
 * @returns {number}
 */
export function statusSkillUpgrades(actor, skillKey) {
  if (!actor?.effects || !skillKey) return 0;
  const up = `system.skills.${skillKey}.upgrades`;
  const down = `system.skills.${skillKey}.downgradeAbility`;
  let total = 0;
  for (const effect of actor.effects) {
    if (!effect.statuses?.size || !effect.active) continue;
    let sum = 0;
    // the list as stored
    for (const change of effect._source.system?.changes ?? []) {
      if (effect.isConditionalChange?.(change)) continue;
      const value = Number(change?.value) || 0;
      if (change?.key === up) sum += value;
      else if (change?.key === down) sum -= value;
    }
    if (sum) total += sum * (effect.getStackCount?.() ?? 1);
  }
  return Math.trunc(total);
}

/**
 * Convert the skill name to how the game handles it
 * @param pool_skill_name skill name to be converted
 * @returns {null|string}
 */
function convert_skill_name(pool_skill_name) {
  CONFIG.logger.debug(`Converting ${pool_skill_name} to skill name`);
  const skills = CONFIG.FFG.skills;
  for (var skill in skills) {
    if (game.i18n.localize(skills[skill]['label']) === pool_skill_name) {
      CONFIG.logger.debug(`Found mapping to ${skill}`);
      return skill;
    }
  }
  // it would appear that sometimes it's value instead of label
  for (var skill in skills) {
    if (skills[skill]['value'] === pool_skill_name) {
      CONFIG.logger.debug(`Found mapping to ${skill}`);
      return skill;
    }
  }
  CONFIG.logger.debug('WARNING: Found no mapping!');
  return null;
}
