import ModifierHelpers from "./helpers/modifiers.js";
import ItemHelpers from "./helpers/item-helpers.js";
import { AE_TYPES } from "./config/ffg-active-effect-types.js";
import { repairCriticalItems } from "./helpers/crit-automation.js";
import { repairCriticalTables } from "./helpers/crit-tables.js";

import { GuardedDialogV2 as DialogV2 } from "./helpers/dialog-helpers.js";

/**
 * Handles all logic related to migrating the system to a new version, including sending notifications
 * @returns {Promise<void>}
 */
export async function handleUpdate() {
  // World migrations and the world-scoped `systemMigrationVersion` write below
  // are GM-only. A non-GM client calling game.settings.set() on a world setting
  // throws ("may not modify world-level setting"); because this is awaited at the
  // top of the "ready" hook, that rejection would abort the entire hook - and
  // silently drop the Destiny Tracker and other ready-time UI for every player.
  // The shared world setting is persisted once by the GM, so players never need
  // to run this.
  // one GM is enough: after an update every GM reconnects at once
  if (!game.user.isActiveGM) return;
  const registeredVersion = game.settings.get("starwarsffg", "systemMigrationVersion");
  const runningVersion = game.system.version;
  if (registeredVersion !== runningVersion) {
    await handleMigration(registeredVersion, runningVersion);
    await sendChanges(runningVersion);
    if (parseFloat(registeredVersion) >= 2.0 || !registeredVersion) {
      await game.settings.set("starwarsffg", "systemMigrationVersion", runningVersion);
    } else {
      // do not register the updated warning and instead throw an error every time that the world is unsupported
      await warnUnsupportedWorld();
    }
  }
}

/**
 * Handles migration logic for the system
 * @param oldVersion - version previously run (from the settings)
 * @param newVersion - version currently running (from game.system.version)
 * @returns {Promise<void>}
 */
async function handleMigration(oldVersion, newVersion) {
  // migration handlers should be added here going forward
  if (parseFloat(oldVersion) < 1.901) {
    await migrateTo1_901();
  }
  if (parseFloat(oldVersion) < 1.906) {
    await migrateTo1_906();
  }
  if (parseFloat(oldVersion) < 1.907) {
    await migrateTo1907();
  }
  if (parseFloat(oldVersion) < 2.1) {
    await migrateCreditsToGlass();
  }
  if (parseFloat(oldVersion) < 2.1) {
    await migrateSpeciesInherentEffects();
  }
  if (parseFloat(oldVersion) < 2.1) {
    await cleanupSpeciesTalentEffects();
  }
  // 2.1.32 made the encumbrance threshold fully derived on the actor as 5 + Brawn. Species
  // inherent effects used to carry that flat +5 themselves, so they must be rebuilt or the
  // baseline is counted twice on every character with a species.
  // Compared with isNewerVersion, not parseFloat: parseFloat("2.1.31") is 2.1, so a patch-level
  // gate written the old way would never fire for a world already on a 2.1.x release.
  if (!oldVersion || foundry.utils.isNewerVersion("2.1.32", oldVersion)) {
    await migrateSpeciesInherentEffects();
  }
  // Catches the species migrateSpeciesInherentEffects cannot rebuild (no stored characteristics to
  // rebuild FROM) and refreshes actors still displaying a pre-repair threshold. Runs after it, so
  // it only has the leftovers to deal with.
  if (!oldVersion || foundry.utils.isNewerVersion("2.1.33", oldVersion)) {
    await repairEncumbranceThresholds();
  }
  // 2.1.34 split "is it on your person" (carried) out of "is it worn / in hand" (equipped).
  // Gear used to stand in for the first with the second, so existing sheets need their carried
  // flag seeded from equipped or every unequipped item suddenly starts weighing something.
  if (!oldVersion || foundry.utils.isNewerVersion("2.1.34", oldVersion)) {
    await migrateGearCarriedState();
  }
  // 2.1.39: armour whose (inherent) effect never received its soak/defence, and careers or
  // specializations whose effect never received their career skills (an OggDude importer race).
  if (!oldVersion || foundry.utils.isNewerVersion("2.1.39", oldVersion)) {
    await repairInherentStatEffects();
  }
  // 4.0.7 automates critical injuries: Head Ringer's description named the wrong characteristics, and
  // a modifier on Compromised would now count its difficulty twice.
  if (!oldVersion || foundry.utils.isNewerVersion("4.0.7", oldVersion)) {
    await repairCriticalItems();
  }
  // 4.0.8: a Critical table that disagrees with the crit items is rebuilt from them (Zyraitix's
  // "Critical Damage" had another rulebook's ranges and a dead link), and the item repair runs again
  // for its new fixes (severities, typos). Both only touch what is still wrong.
  if (!oldVersion || foundry.utils.isNewerVersion("4.0.8", oldVersion)) {
    await repairCriticalTables();
    await repairCriticalItems();
  }
  // 5.0.15: the equip toggle used to leave the effects of uninstalled modifications as they were, so
  // ones that arrived switched on (Superior Armor Customization dropped onto armour) applied from
  // armour nobody was wearing.
  if (!oldVersion || foundry.utils.isNewerVersion("5.0.15", oldVersion)) {
    await repairUninstalledModEffects();
  }
  // 5.0.28: a modifier corrected under the same key left its effect on the old stat, so nine shields'
  // Deflection gave melee defence instead of ranged.
  if (!oldVersion || foundry.utils.isNewerVersion("5.0.28", oldVersion)) {
    await repairModifierEffectTargets();
  }
  await warnTheme();
}

/**
 * Sends a notification to all users in the game that the system has been updated
 * @param newVersion - version currently running (from game.system.version)
 * @returns {Promise<void>}
 */
async function sendChanges(newVersion) {
  const template = "systems/starwarsffg/templates/notifications/new_version.html";
  const html = await foundry.applications.handlebars.renderTemplate(template, { version: newVersion });
  const messageData = {
    user: game.user.id,
    style: CONST.CHAT_MESSAGE_STYLES.OTHER,
    content: html,
  };
  ChatMessage.create(messageData);
}

/**
 * Notify users if they are using the now-retired theme
 * @returns {Promise<void>}
 */
async function warnTheme() {
  if (game.settings.get("starwarsffg", "ui-uitheme") === "default") {
    const messageData = {
      user: game.user.id,
      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
      content: "You are using an unsupported theme. Expected issues, or swap to the Mandar theme.<br>(This message will only show once.)",
    };
    ChatMessage.create(messageData);
  }
}

/**
 * Handles updating talents from species on actors to be a "species" talent rather than the default type
 * @returns {Promise<void>}
 */
async function migrateTo1_901() {
  for (const actor of game.actors) {
    for (const species of actor.items.filter(a => a.type === "species")) {
      for (const talent of Object.values(species.system.talents)) {
        await actor.items.find(i => i.name === talent.name)?.update({flags: {starwarsffg: {fromSpecies: true}}});
      }
    }
  }
}

/**
 * Updates settings pointing to system compendiums to instead point to world-level compendiums
 * @returns {Promise<void>}
 */
async function migrateTo1_906() {
  // specializations
  let compendiums = [];
  for (const compendium of game.settings.get("starwarsffg", "specializationCompendiums").split(",")) {
    if (compendium.includes("starwarsffg.")) {
      compendiums.push(compendium.replace("starwarsffg.", "world."));
    } else {
      compendiums.push(compendium);
    }
  }
  game.settings.set("starwarsffg", "specializationCompendiums", compendiums.join(","));
  // signature abilities
  compendiums = [];
  for (const compendium of game.settings.get("starwarsffg", "signatureAbilityCompendiums").split(",")) {
    if (compendium.includes("starwarsffg.")) {
      compendiums.push(compendium.replace("starwarsffg.", "world."));
    } else {
      compendiums.push(compendium);
    }
  }
  game.settings.set("starwarsffg", "signatureAbilityCompendiums", compendiums.join(","));
  // force powers
  compendiums = [];
  for (const compendium of game.settings.get("starwarsffg", "forcePowerCompendiums").split(",")) {
    if (compendium.includes("starwarsffg.")) {
      compendiums.push(compendium.replace("starwarsffg.", "world."));
    } else {
      compendiums.push(compendium);
    }
  }
  game.settings.set("starwarsffg", "forcePowerCompendiums", compendiums.join(","));
  // talents
  compendiums = [];
  for (const compendium of game.settings.get("starwarsffg", "talentCompendiums").split(",")) {
    if (compendium.includes("starwarsffg.")) {
      compendiums.push(compendium.replace("starwarsffg.", "world."));
    } else {
      compendiums.push(compendium);
    }
  }
  game.settings.set("starwarsffg", "talentCompendiums", compendiums.join(","));
}

/**
 * Creates Active Effects on all relevant items and reduces actor stats to account for this
 * @returns {Promise<void>}
 */
async function migrateTo1907() {
  try {
    for (const actor of game.actors) {
      const xpLog = actor.getFlag("starwarsffg", "xpLog") || [];
      const updatedLog = [];
      const purchaseRegex = new RegExp("<b>(.*?)</b>: (.*?) <b>(.*?)</b>.*<b>(.*?)</b> \\((.*?) available, (.*?) total");
      const grantRegex = new RegExp("<b>(.*?)</b>: (\\w*) granted <b>(.*?)</b>.*: (.*?) \\((.*?) available, (.*?) total");

      for (const entry of xpLog) {
        if (typeof entry === 'string') {
          const parsedEntry = entry.match(purchaseRegex);
          if (parsedEntry && parsedEntry.length === 7) {
            // normal spend
            updatedLog.push({
              action: parsedEntry[2].replace('spent', 'purchased'),
              id: undefined,
              xp: {
                cost: parsedEntry[3],
                available: parsedEntry[5],
                total: parsedEntry[6],
              },
              date: parsedEntry[1],
              description: parsedEntry[4],
            });
          } else {
            // "<font color=\"green\"><b>2024-08-08</b>: Self granted <b>50</b> XP, reason: manual grant (50 available, 0 total)</font>"
            // "<font color=\"green\"><b>2025-07-09</b>: GM granted <b>5</b> XP, reason: feel like it, bubs (175 available, 110 total)</font>"
            const parsedEntry = entry.match(grantRegex);
            if (parsedEntry && parsedEntry.length === 7) {
              updatedLog.push({
                action: parsedEntry[2].replace('GM', 'granted').replace('Self', 'adjusted'),
                id: undefined,
                xp: {
                  cost: parsedEntry[3],
                  available: parsedEntry[5],
                  total: parsedEntry[6],
                },
                date: parsedEntry[1],
                description: parsedEntry[4],
              });
            }
          }
        }
      }
      actor.setFlag("starwarsffg", "xpLog", updatedLog);
    }
    // iterate over actors to update their stats
    for (const actor of game.actors) {
      // record the initial stats so we can subtract them out later
      let inputStats = {
        system: {},
      };

      // collect the initial stats
      if (["character", "nemesis", "rival"].includes(actor.type)) {
        // characteristics
        inputStats.system.characteristics = {};
        for (const characteristic in actor.system.characteristics) {
          inputStats.system.characteristics[characteristic] = {
            value: actor.system.characteristics[characteristic].value,
          }
        }
        // wounds, soak, strain, defense, encumbrance
        inputStats.system.stats = {
          wounds: foundry.utils.deepClone(actor.system.stats.wounds),
          soak: foundry.utils.deepClone(actor.system.stats.soak),
          defence: foundry.utils.deepClone(actor.system.stats.defence),
          encumbrance: foundry.utils.deepClone(actor.system.stats.encumbrance),
        };
        if (actor.type !== "rival") {
          inputStats.system.stats.strain = foundry.utils.deepClone(actor.system.stats.strain);
        }
        // skills
        inputStats.system.skills = foundry.utils.deepClone(actor.system.skills);
      }

      for (const item of actor.items) {
        // trigger modifier AEs to be created
        const itemData = actor.items.get(item.id).toJSON();
        itemData.data = itemData.system;
        delete itemData.flags;

        // trigger inherent AEs to be created
        await item._onCreateAEs({parent: true}, true);
        await ModifierHelpers.applyActiveEffectOnUpdate(item, itemData);
      }

      const updatedStats = game.actors.get(actor.id);
      const finalStats = foundry.utils.deepClone(inputStats);

      if (["character", "nemesis", "rival"].includes(actor.type)) {
        // characteristics
        for (const characteristic in actor.system.characteristics) {
          finalStats.system.characteristics[characteristic].value = updatedStats.system.characteristics[characteristic].value - ((updatedStats.system.characteristics[characteristic].value - foundry.utils.deepClone(inputStats.system.characteristics[characteristic].value)) * 2);
        }
        // wounds
        finalStats.system.stats.wounds.max = updatedStats.system.stats.wounds.max - ((updatedStats.system.stats.wounds.max - inputStats.system.stats.wounds.max) * 2);
        // strain
        if (actor.type !== "rival") {
          finalStats.system.stats.strain.max = updatedStats.system.stats.strain.max - ((updatedStats.system.stats.strain.max - inputStats.system.stats.strain.max) * 2);
        }
        // soak
        finalStats.system.stats.soak.value = Math.max(updatedStats.system.stats.soak.value - ((updatedStats.system.stats.soak.value - inputStats.system.stats.soak.value) * 2), 0);
        // defense
        finalStats.system.stats.defence.melee = updatedStats.system.stats.defence.melee - ((updatedStats.system.stats.defence.melee - inputStats.system.stats.defence.melee) * 2);
        finalStats.system.stats.defence.ranged = updatedStats.system.stats.defence.ranged - ((updatedStats.system.stats.defence.ranged - inputStats.system.stats.defence.ranged) * 2);
        // encumbrance
        finalStats.system.stats.encumbrance.max = updatedStats.system.stats.encumbrance.max - ((updatedStats.system.stats.encumbrance.max - inputStats.system.stats.encumbrance.max) * 2);

        // skills
        for (const skill in actor.system.skills) {
          finalStats.system.skills[skill].rank = updatedStats.system.skills[skill].rank - ((updatedStats.system.skills[skill].rank - foundry.utils.deepClone(inputStats.system.skills[skill].rank)) * 2);
        }

        await updatedStats.update({system: finalStats.system});
        // certain changes get clobbered if done in this single update, so split them out
        await updatedStats.update({"system.stats.soak.value": finalStats.system.stats.soak.value});
        await updatedStats.update({"system.stats.wounds.max": finalStats.system.stats.wounds.max});
        if (actor.type !== "rival") {
          await updatedStats.update({"system.stats.strain.max": finalStats.system.stats.strain.max});
        }
      }
    }

    // now that the stats have been updated, create AEs for remaining speciality items
    // I'm not sure why, but making changes in the same loop results in duplication bugs
    for (const actor of game.actors) {
      for (const item of actor.items) {
        // rename any mods using the old naming scheme and create active effects for them
        if (item.type === "specialization") {
          const toCreate = [];
          for (let i = 0; i < 20; i++) {
            const attributes = item.system.talents[`talent${i}`].attributes;
            if (attributes && Object.keys(attributes).length > 0) {
              for (const attribute in attributes) {
                if (!attribute.startsWith("attr")) {
                  // the attribute is using an older form, update it to the new naming scheme
                  const nk = `attr${new Date().getTime()}`;
                  item.system.talents[`talent${i}`].attributes[nk] = attributes[attribute];
                  item.system.talents[`talent${i}`].attributes[`-=${attribute}`] = null;
                  delete item.system.talents[`talent${i}`].attributes[attribute];
                  // ensure further keys have a new entry
                  await new Promise(r => setTimeout(r, 1));

                  const explodedMods = ModifierHelpers.explodeMod(
                    item.system.talents[`talent${i}`].attributes[nk].modtype,
                    item.system.talents[`talent${i}`].attributes[nk].mod,
                    "talent"
                  );
                  const changes = [];
                  for (const curMod of explodedMods) {
                    changes.push({
                      key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
                      type: AE_TYPES.ADD,
                      value: item.system.talents[`talent${i}`].attributes[nk].value,
                    });
                  }
                  // add an active effect with the changes we've just built, synced to the learned state
                  toCreate.push({
                    name: nk,
                    changes: changes,
                    disabled: !item.system.talents[`talent${i}`].islearned,
                  });
                }
              }
            }
          }
          await item.update({"system.talents": item.system.talents});
          if (toCreate.length > 0) {
            await item.createEmbeddedDocuments("ActiveEffect", toCreate);
          }
        } else if (item.type === "forcepower") {
          const toCreate = [];
          for (let i = 0; i < 16; i++) {
            const attributes = item.system.upgrades[`upgrade${i}`].attributes;
            if (attributes && Object.keys(attributes).length > 0) {
              for (const attribute in attributes) {
                if (!attribute.startsWith("attr")) {
                  // the attribute is using an older form, update it to the new naming scheme
                  const nk = `attr${new Date().getTime()}`;
                  item.system.upgrades[`upgrade${i}`].attributes[nk] = attributes[attribute];
                  item.system.upgrades[`upgrade${i}`].attributes[`-=${attribute}`] = null;
                  delete item.system.upgrades[`upgrade${i}`].attributes[attribute];
                  // ensure further keys have a new entry
                  await new Promise(r => setTimeout(r, 1));

                  const explodedMods = ModifierHelpers.explodeMod(
                    item.system.upgrades[`upgrade${i}`].attributes[nk].modtype,
                    item.system.upgrades[`upgrade${i}`].attributes[nk].mod,
                    "upgrade"
                  );
                  const changes = [];
                  for (const curMod of explodedMods) {
                    changes.push({
                      key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
                      type: AE_TYPES.ADD,
                      value: item.system.upgrades[`upgrade${i}`].attributes[nk].value,
                    });
                  }
                  // add an active effect with the changes we've just built, synced to the learned state
                  toCreate.push({
                    name: nk,
                    changes: changes,
                    disabled: !item.system.upgrades[`upgrade${i}`].islearned,
                  });
                }
              }
            }
          }
          await item.update({"system.upgrades": item.system.upgrades});

          if (toCreate.length > 0) {
            await item.createEmbeddedDocuments("ActiveEffect", toCreate);
          }
        } else if (item.type === "signatureability") {
          const toCreate = [];

          for (let i = 0; i < 8; i++) {
            const attributes = item.system.upgrades[`upgrade${i}`].attributes;
            if (attributes && Object.keys(attributes).length > 0) {
              for (const attribute in attributes) {
                if (!attribute.startsWith("attr")) {
                  // the attribute is using an older form, update it to the new naming scheme
                  const nk = `attr${new Date().getTime()}`;
                  item.system.upgrades[`upgrade${i}`].attributes[nk] = attributes[attribute];
                  item.system.upgrades[`upgrade${i}`].attributes[`-=${attribute}`] = null;
                  delete item.system.upgrades[`upgrade${i}`].attributes[attribute];
                  // ensure further keys have a new entry
                  await new Promise(r => setTimeout(r, 1));

                  const explodedMods = ModifierHelpers.explodeMod(
                    item.system.upgrades[`upgrade${i}`].attributes[nk].modtype,
                    item.system.upgrades[`upgrade${i}`].attributes[nk].mod,
                    "upgrade"
                  );
                  const changes = [];
                  for (const curMod of explodedMods) {
                    changes.push({
                      key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
                      type: AE_TYPES.ADD,
                      value: item.system.upgrades[`upgrade${i}`].attributes[nk].value,
                    });
                  }
                  // add an active effect with the changes we've just built, synced to the learned state
                  toCreate.push({
                    name: nk,
                    changes: changes,
                    disabled: !item.system.upgrades[`upgrade${i}`].islearned,
                  });
                }
              }
            }
          }
          await item.update({"system.upgrades": item.system.upgrades});

          if (toCreate.length > 0) {
            await item.createEmbeddedDocuments("ActiveEffect", toCreate);
          }
        }
      }
    }

    // handle items
    for (const item of game.items) {
      // trigger inherent AEs to be created
      await item._onCreateAEs({parent: false});
      // trigger modifier AEs to be created
      const itemData = item.toJSON();
      itemData.data = itemData.system;
      try {
        await ModifierHelpers.applyActiveEffectOnUpdate(item, itemData);
      } catch (e) {
        ui.notifications.warn(`Failed to migrate item ${item.name}, it may need to be recreated by hand`);
      }
    }
  } catch (e) {
    ui.notifications.error("The migration to 1.907 has failed for an unknown world. You may need to replace items on actors with items to fully experience 1.907.");
    CONFIG.logger.debug(e);
  }
}

/**
 * Migrate legacy single-value credits (system.stats.credits.value) into the new currency system
 * (system.currency.<defaultCurrency>). Only seeds the default currency when it is still empty, so
 * re-running the migration is safe and never clobbers a balance a user has already set.
 * @returns {Promise<void>}
 */
async function migrateCreditsToGlass() {
  try {
    const defaultKey =
      CONFIG.FFG?.defaultCurrency && CONFIG.FFG?.currencies?.[CONFIG.FFG.defaultCurrency]
        ? CONFIG.FFG.defaultCurrency
        : "glass";
    for (const actor of game.actors) {
      if (!["character", "minion", "rival", "nemesis"].includes(actor.type)) continue;
      const legacy = Number(actor.system?.stats?.credits?.value) || 0;
      const current = Number(actor.system?.currency?.[defaultKey]) || 0;
      if (legacy > 0 && current === 0) {
        await actor.update({ [`system.currency.${defaultKey}`]: legacy });
        CONFIG.logger.debug(`Migrated ${legacy} credits to currency.${defaultKey} for ${actor.name}`);
      }
    }
  } catch (e) {
    ui.notifications.error("The currency migration (credits -> Glass) failed for an unknown world. You may need to set actor currency by hand.");
    CONFIG.logger.debug(e);
  }
}

/**
 * Backfill / repair the (inherent) Active Effect on species items.
 *
 * A species built from scratch is created with an empty inherent effect, and under the old
 * applyActiveEffectOnUpdate logic its characteristics were never written into it (the update loop
 * only touched changes that already existed). Such species carry their characteristics in
 * system.attributes but have an empty or partial inherent effect, so nothing applies to actors -
 * and the stale state used to throw when the species was next edited.
 *
 * This rebuilds each species' inherent changes from its stored attributes using the same derivation
 * as the create path (characteristics, base Soak, and the derived Wound/Strain
 * thresholds: WT = Wounds + Brawn, ST = Strain + Willpower). The encumbrance change carries the
 * species' Brawn alone - the flat +5 baseline is derived on the actor. It is idempotent: a
 * species whose inherent effect already matches is left untouched, and one with no characteristics
 * stored is skipped. User modifiers live in their own separate Active Effects and are never touched.
 *
 * Runs automatically on version bump, and can be run by hand at any time (as a GM) via:
 *   game.ffg.migrateSpeciesInherentEffects()
 * @returns {Promise<{scanned: number, repaired: number, items: string[]}>}
 */
export async function migrateSpeciesInherentEffects() {
  if (!game.user?.isGM) {
    ui.notifications.warn("The species inherent-effect repair must be run by a GM.");
    return { scanned: 0, repaired: 0 };
  }

  // The desired inherent change list, from the species' stored attributes: the same builder the
  // create path and the importer use. This helper used to be a local copy that read `item.type`,
  // which was not in scope here: every call threw a ReferenceError, caught per item below, so the
  // repair logged a failure for each species and never rebuilt a single one.
  const buildInherentChanges = (attributes) => ModifierHelpers.buildSpeciesInherentChanges(attributes);

  // Compare two change lists ignoring order; treats values as strings so 3 and "3" match (Active
  // Effect changes are stored as strings), avoiding needless updates that would re-render sheets.
  const changesEqual = (a, b) => {
    if (a.length !== b.length) return false;
    // `c.type ?? c.mode`: V14 stores the change kind as the string `type` and keeps
    // `mode` only as a deprecated getter (removed in V16). Short-circuiting means
    // `mode` is never read when `type` exists, so this does not warn.
    // The desired list is built with the numeric `mode`, so fold that onto the V14 name as well:
    // compared raw, "add" never equalled 2 and every species was rewritten on every run.
    const MODE_TYPES = ["custom", "multiply", "add", "downgrade", "upgrade", "override"];
    const kind = (c) => c.type ?? MODE_TYPES[c.mode] ?? c.mode;
    const norm = (list) => [...list]
      .map(c => `${c.key}\u0000${kind(c)}\u0000${c.value}`)
      .sort();
    const na = norm(a);
    const nb = norm(b);
    return na.every((v, i) => v === nb[i]);
  };

  const repairItem = async (item) => {
    // skip anything without characteristics to rebuild from (e.g. a species that never got saved)
    const attributes = item.system?.attributes ?? {};
    const hasInherentAttrs = Object.keys(attributes).some(k => !k.startsWith("attr"));
    if (!hasInherentAttrs) return false;

    const desired = buildInherentChanges(attributes);
    if (!desired.length) return false;

    const inherent = item.effects.find(e => e.name === "(inherent)");
    if (!inherent) {
      await item.createEmbeddedDocuments("ActiveEffect", [{
        name: "(inherent)",
        img: item.img,
        changes: desired,
      }]);
      return true;
    }
    if (changesEqual(inherent.changes, desired)) return false;
    await inherent.update({ changes: desired });
    return true;
  };

  let scanned = 0;
  let repaired = 0;
  const collections = [game.items, ...game.actors.map(a => a.items)];
  for (const collection of collections) {
    for (const item of collection) {
      if (item.type !== "species") continue;
      // never touch items sourced from a (locked) compendium
      if (item.pack) continue;
      scanned += 1;
      try {
        if (await repairItem(item)) {
          repaired += 1;
          CONFIG.logger.debug(`Repaired inherent effect on species "${item.name}" (${item.uuid})`);
        }
      } catch (e) {
        CONFIG.logger.error(`Failed to repair inherent effect on species "${item?.name}"`, e);
      }
    }
  }

  ui.notifications.info(`Species inherent-effect repair complete: ${repaired} of ${scanned} species updated.`);
  CONFIG.logger.debug(`migrateSpeciesInherentEffects: scanned ${scanned}, repaired ${repaired}`);
  return { scanned, repaired };
}

/**
 * Repair encumbrance thresholds on existing actors.
 *
 * The threshold is derived as 5 + Brawn (ActorFFG#_seedEncumbranceThreshold), with every Brawn
 * source contributing its own matching `system.stats.encumbrance.max` change on top. Species built
 * before that change carry the flat +5 inside their own (inherent) effect as well, which lands the
 * character at roughly double the correct threshold - Brawn 1 showing 11 instead of 6.
 *
 * migrateSpeciesInherentEffects() already rebuilds a species' inherent changes, but only for a
 * species that still has its characteristics stored in `system.attributes`; one that lost them (an
 * old drag-and-drop copy, a hand-built species) is skipped and keeps the stale +5. This repair does
 * not depend on those attributes at all. It enforces the invariant directly on the effect: within
 * an (inherent) effect, the `system.stats.encumbrance.max` change must equal the Brawn that the
 * SAME effect grants, because the flat 5 now comes from the actor.
 *
 * Only `(inherent)` effects on species are touched. A user's own modifiers live in separate effects
 * and are left alone, so a talent or item deliberately granting extra encumbrance still applies.
 *
 * Every personal-scale actor is then re-prepared and re-rendered. That is the other half of the
 * symptom: repairing an effect two levels down (actor -> species item -> effect) does not reliably
 * force the actor to recompute, so a corrected character keeps showing the old threshold until
 * something else edits it.
 *
 * Safe to run repeatedly; a species already satisfying the invariant is not written.
 *
 * Run as a GM via:
 *   game.ffg.repairEncumbranceThresholds()
 * @returns {Promise<{species: number, repaired: number, actors: number, review: string[]}>}
 */
export async function repairEncumbranceThresholds() {
  if (!game.user?.isGM) {
    ui.notifications.warn("The encumbrance repair must be run by a GM.");
    return { species: 0, repaired: 0, actors: 0, review: [] };
  }

  const ENCUMBRANCE_KEY = "system.stats.encumbrance.max";
  const BRAWN_KEY = "system.characteristics.Brawn.value";
  const PERSONAL_TYPES = ["character", "minion", "rival", "nemesis"];

  let species = 0;
  let repaired = 0;

  const repairSpecies = async (item) => {
    const inherent = item.effects.find((e) => e.name === "(inherent)");
    if (!inherent) return false;
    const changes = foundry.utils.deepClone(inherent.changes);
    // The Brawn this same effect grants is what the encumbrance change must mirror. Absent means
    // the species grants no Brawn, so it must contribute no encumbrance either.
    const want = parseInt(changes.find((c) => c.key === BRAWN_KEY)?.value, 10) || 0;

    let dirty = false;
    for (const change of changes) {
      if (change.key !== ENCUMBRANCE_KEY) continue;
      if ((parseInt(change.value, 10) || 0) === want) continue;
      change.value = want;
      dirty = true;
    }
    if (!dirty) return false;
    await inherent.update({ changes });
    return true;
  };

  for (const collection of [game.items, ...game.actors.map((a) => a.items)]) {
    for (const item of collection) {
      if (item.type !== "species") continue;
      if (item.pack) continue; // never touch a locked compendium
      species += 1;
      try {
        if (await repairSpecies(item)) {
          repaired += 1;
          CONFIG.logger.debug(`Repaired encumbrance on species "${item.name}" (${item.uuid})`);
        }
      } catch (e) {
        CONFIG.logger.error(`Failed to repair encumbrance on species "${item?.name}"`, e);
      }
    }
  }

  // Re-prepare and re-render every personal-scale actor, not only the repaired ones: an actor whose
  // species was fixed in an earlier run (or by migrateSpeciesInherentEffects) can still be showing
  // the pre-repair threshold for the same reason.
  const actors = game.actors.filter((a) => PERSONAL_TYPES.includes(a.type));
  for (const actor of actors) {
    try {
      // reset(), NEVER prepareData(). prepareData() does not re-initialize `system` from `_source`
      // first, so calling it on an already-prepared actor runs applyActiveEffects() over data that
      // already has those effects applied and every effect lands a second time - a species granting
      // +1 Brawn reads as +2, and every characteristic, threshold and dice pool derived from it
      // doubles. reset() re-initializes from source and re-prepares from a clean base.
      actor.reset();
      if (actor.sheet?.rendered) actor.sheet.render(false);
    } catch (e) {
      CONFIG.logger.error(`Failed to refresh actor "${actor?.name}"`, e);
    }
  }

  // Anything still off 5 + Brawn is reported rather than "fixed": a deliberate modifier (a talent,
  // a species trait, an item granting extra capacity) is a legitimate reason to differ, and this
  // repair must not silently undo one.
  const review = [];
  for (const actor of actors) {
    const brawn = parseInt(actor.system?.characteristics?.Brawn?.value, 10) || 0;
    const max = parseInt(actor.system?.stats?.encumbrance?.max, 10) || 0;
    if (max !== 5 + brawn) review.push(`${actor.name}: threshold ${max}, 5 + Brawn ${brawn} = ${5 + brawn}`);
  }

  ui.notifications.info(
    `Encumbrance repair: ${repaired} of ${species} species corrected, ${actors.length} actors refreshed` +
    (review.length ? `, ${review.length} to review (see console)` : "")
  );
  if (review.length) {
    CONFIG.logger.warn("Actors whose encumbrance threshold is not 5 + Brawn (a deliberate modifier is a valid reason):", review);
  }
  CONFIG.logger.debug(`repairEncumbranceThresholds: species ${species}, repaired ${repaired}, actors ${actors.length}`);
  return { species, repaired, actors: actors.length, review };
}

/**
 * Remove duplicate talent Active Effects that were copied onto species items.
 *
 * Older versions transferred a dropped talent's Active Effect onto the species itself, in addition to
 * granting the talent as its own item (which already carries that effect) when the species was added
 * to a character. The result was the talent's modifier applying twice (e.g. Gearhead). New drops no
 * longer copy the effect; this removes the stale copies from existing species.
 *
 * A transferred copy keeps the source talent's effect name - a unique attr<timestamp> - so it never
 * collides with the species' own modifier effects or its (inherent) effect. We therefore fetch each
 * granting talent, collect its effect names, and delete only species effects whose names match. If a
 * talent's source can't be resolved it is skipped (safe: we simply don't remove that copy rather than
 * risk deleting the wrong effect).
 *
 * Runs automatically on version bump, and can be run by hand at any time (as a GM) via:
 *   game.ffg.cleanupSpeciesTalentEffects()
 * @returns {Promise<{scanned: number, removed: number}>}
 */
export async function cleanupSpeciesTalentEffects() {
  if (!game.user?.isGM) {
    ui.notifications.warn("The species talent-effect cleanup must be run by a GM.");
    return { scanned: 0, removed: 0 };
  }

  const cleanItem = async (item) => {
    const talents = item.system?.talents ?? {};
    const talentIds = Object.keys(talents);
    if (!talentIds.length) return 0;

    const talentEffectNames = new Set();
    for (const talentId of talentIds) {
      const source = talents[talentId]?.source;
      if (!source) continue;
      let talentItem = null;
      try {
        talentItem = await fromUuid(source);
      } catch {
        talentItem = null;
      }
      if (!talentItem) continue;
      for (const effect of talentItem.effects) {
        if (effect.name && effect.name !== "(inherent)") talentEffectNames.add(effect.name);
      }
    }
    if (!talentEffectNames.size) return 0;

    const toDelete = item.effects
      .filter(e => e.name !== "(inherent)" && talentEffectNames.has(e.name))
      .map(e => e.id);
    if (!toDelete.length) return 0;

    await item.deleteEmbeddedDocuments("ActiveEffect", toDelete);
    return toDelete.length;
  };

  let scanned = 0;
  let removed = 0;
  const collections = [game.items, ...game.actors.map(a => a.items)];
  for (const collection of collections) {
    for (const item of collection) {
      if (item.type !== "species") continue;
      if (item.pack) continue;
      scanned += 1;
      try {
        const n = await cleanItem(item);
        if (n) {
          removed += n;
          CONFIG.logger.debug(`Removed ${n} duplicate talent effect(s) from species "${item.name}" (${item.uuid})`);
        }
      } catch (e) {
        CONFIG.logger.error(`Failed to clean transferred talent effects on species "${item?.name}"`, e);
      }
    }
  }

  ui.notifications.info(`Species talent-effect cleanup complete: removed ${removed} duplicate effect(s) across ${scanned} species.`);
  CONFIG.logger.debug(`cleanupSpeciesTalentEffects: scanned ${scanned}, removed ${removed}`);
  return { scanned, removed };
}

/**
 * Seed `system.equippable.carried` on gear already sitting on characters.
 *
 * Before 2.1.34 gear contributed encumbrance ONLY while equipped, which was the system standing in
 * for "did you actually bring it" with the only flag it had. Carried is now its own axis and
 * defaults to true, so without this pass every unequipped item on every sheet would start counting
 * the moment the world loaded and characters would appear to have gained encumbrance overnight.
 * Setting carried = equipped reproduces each character's current total exactly; gear added from
 * here on gets the schema default (carried), which is what the rules actually say.
 *
 * Scope is deliberately narrow:
 *  - Gear only. Weapons and armour always counted whether equipped or not, so the `true` default
 *    already preserves their totals and touching them would change numbers rather than keep them.
 *  - Owned gear only, on personal-scale actors. Unowned world/compendium items are templates with
 *    no encumbrance total to preserve, and vehicles ignore the carried flag entirely (everything in
 *    a cargo hold counts), so marking cargo "not carried" would only mislead the next person to
 *    drag it onto a character.
 *  - Only writes the items that actually need it (unequipped ones); equipped gear already resolves
 *    to the correct default.
 *
 * @returns {Promise<{actors: number, items: number}>} counts of actors touched and items updated
 */
async function migrateGearCarriedState() {
  const PERSONAL_TYPES = ["character", "minion", "rival", "nemesis"];
  let actorsTouched = 0;
  let itemsUpdated = 0;

  for (const actor of game.actors) {
    if (!PERSONAL_TYPES.includes(actor.type)) continue;
    try {
      const updates = actor.items
        .filter((item) => item.type === "gear" && !item.system?.equippable?.equipped)
        .map((item) => ({ _id: item.id, "system.equippable.carried": false }));
      if (!updates.length) continue;
      await actor.updateEmbeddedDocuments("Item", updates);
      actorsTouched += 1;
      itemsUpdated += updates.length;
      CONFIG.logger.debug(`Seeded carried state on ${updates.length} gear item(s) for actor "${actor.name}"`);
    } catch (e) {
      CONFIG.logger.error(`Failed to seed gear carried state on actor "${actor?.name}"`, e);
    }
  }

  CONFIG.logger.debug(`Gear carried-state migration: ${itemsUpdated} item(s) across ${actorsTouched} actor(s)`);
  return { actors: actorsTouched, items: itemsUpdated };
}

/**
 * Repair (inherent) effects that never received their item's stats: armour soak/defence, and the
 * career skills of careers and specializations (see ItemHelpers.syncInherentStatEffect for why they
 * went missing). Worn armour affected by this gave its wearer no soak or defence at all. Also builds
 * the effects that installed attachments never brought along (ItemHelpers.createMissingModifierEffects),
 * without which their actor-level modifiers - defence, skill boosts and so on - never applied.
 *
 * World items and items owned by player characters only. Adversaries are skipped: their stored soak,
 * defence and skills come from a stat block that already includes their gear, so filling in their
 * items' effects would count the armour twice (the adversary importer leaves them at zero on
 * purpose). Compendium content is left as it is and is healed as it is dragged out
 * (ItemFFG#_onCreate). Armour that is filled in and not worn is switched off, so it cannot start
 * applying. Safe to run repeatedly - an item already in line is not written.
 *
 * Run as a GM via:
 *   game.ffg.repairInherentStatEffects()
 * @returns {Promise<{scanned: number, repaired: number, items: string[]}>}
 */
export async function repairInherentStatEffects() {
  if (!game.user?.isGM) {
    ui.notifications.warn("The inherent-effect repair must be run by a GM.");
    return { scanned: 0, repaired: 0, items: [] };
  }
  const TYPES = ["armour", "career", "specialization", "weapon", "shipweapon"];
  let scanned = 0;
  let repaired = 0;
  // Every item written, so a GM can check exactly what the repair touched.
  const items = [];
  const characters = game.actors.filter((a) => a.type === "character");
  for (const collection of [game.items, ...characters.map((a) => a.items)]) {
    for (const item of collection) {
      if (!TYPES.includes(item.type) || item.pack) continue;
      scanned += 1;
      try {
        // Both run: armour needs its own stats AND its attachments' effects checked.
        const statFixed = await ItemHelpers.syncInherentStatEffect(item);
        const created = await ItemHelpers.createMissingModifierEffects(item);
        if (statFixed || created) {
          repaired += 1;
          items.push(`${item.actor ? `${item.actor.name} :: ` : ""}${item.name} [${item.type}]${statFixed ? " stats" : ""}${created ? ` +${created} attachment effect(s)` : ""}`);
          CONFIG.logger.debug(`Repaired inherent effect on ${item.type} "${item.name}" (${item.uuid})`);
        }
      } catch (e) {
        CONFIG.logger.error(`Failed to repair inherent effect on "${item?.name}"`, e);
      }
    }
  }
  if (repaired) {
    ui.notifications.info(`Inherent-effect repair: ${repaired} of ${scanned} armour/weapon/career/specialization items updated (listed in the console).`);
    console.info(`starwarsffg | inherent-effect repair updated:\n${items.join("\n")}`);
  }
  CONFIG.logger.debug(`repairInherentStatEffects: scanned ${scanned}, repaired ${repaired}`);
  return { scanned, repaired, items };
}

/**
 * Switch off the Active Effects of modifications that are not installed on characters' weapons and
 * armour (and switch on what the equip state says should apply).
 *
 * Before 5.0.15 the equip toggle skipped such effects instead of suspending them, so an effect that
 * arrived switched on - an attachment's effects are copied as they were on the dropped attachment -
 * stayed on whatever the item's equip state: unworn armour with Superior Armor Customization added
 * soak to its owner. Only items with such an effect switched on are touched, and they get exactly
 * what toggling their equip state now does.
 *
 * Run as a GM via:
 *   game.ffg.repairUninstalledModEffects()
 * @returns {Promise<{scanned: number, repaired: number, items: string[]}>}
 */
export async function repairUninstalledModEffects() {
  if (!game.user?.isGM) {
    ui.notifications.warn("The modification-effect repair must be run by a GM.");
    return { scanned: 0, repaired: 0, items: [] };
  }
  let scanned = 0;
  const items = [];
  for (const actor of game.actors.filter((a) => a.type === "character")) {
    for (const item of actor.items) {
      if (!["armour", "weapon"].includes(item.type) || !item.system?.equippable) continue;
      scanned += 1;
      try {
        let stray = false;
        for (const effect of item.effects) {
          if (effect.disabled) continue;
          if (!(await ItemHelpers.shouldUpdateAEStatus(item, effect))) { stray = true; break; }
        }
        if (!stray) continue;
        await item._syncEquipEffects();
        items.push(`${actor.name} :: ${item.name} [${item.type}]`);
      } catch (e) {
        CONFIG.logger.error(`Failed to repair modification effects on "${item?.name}"`, e);
      }
    }
  }
  if (items.length) {
    ui.notifications.info(`Modification-effect repair: ${items.length} weapon/armour item(s) had effects of uninstalled modifications switched on; fixed (listed in the console).`);
    console.info(`starwarsffg | modification-effect repair updated:\n${items.join("\n")}`);
  }
  CONFIG.logger.debug(`repairUninstalledModEffects: scanned ${scanned}, repaired ${items.length}`);
  return { scanned, repaired: items.length, items };
}

/**
 * Point the Active Effects of qualities and attachments at the stat their modifier names.
 *
 * Before 5.0.28 correcting a modifier under the same key left its effect on the old stat: shields whose
 * Deflection was once entered as melee defence kept giving that instead of ranged defence. Only items with
 * such an effect, or one whose value was saved as NaN, are touched, in the Items directory and on every actor.
 *
 * Also adds the effects imported qualities never had, in the Items directory and on characters. Not on NPCs:
 * an imported stat block's defence already counts its weapons.
 *
 * Run as a GM via:
 *   game.ffg.repairModifierEffectTargets()
 * @returns {Promise<{scanned: number, repaired: number, items: string[]}>}
 */
export async function repairModifierEffectTargets() {
  if (!game.user?.isGM) {
    ui.notifications.warn("The modifier-effect repair must be run by a GM.");
    return { scanned: 0, repaired: 0, items: [] };
  }
  let scanned = 0;
  const items = [];
  for (const collection of [game.items, ...game.actors.map((actor) => actor.items)]) {
    for (const item of collection) {
      if (!["armour", "weapon", "shipweapon"].includes(item.type)) continue;
      scanned += 1;
      try {
        const targets = ItemHelpers.modifierTargets(item);
        const broken = (effect) =>
          ItemHelpers.hasStaleTarget(effect, targets) ||
          (targets.has(effect.name) && (effect._source.system?.changes ?? []).some((change) => change.key && String(change.value) === "NaN"));
        const stale = item.effects.some(broken);
        const created = !item.actor || item.actor.type === "character" ? await ItemHelpers.createMissingModifierEffects(item) : 0;
        if (stale) await ItemHelpers.syncAEStatus(item, item.effects);
        if (!stale && !created) continue;
        items.push(`${item.actor ? `${item.actor.name} :: ` : ""}${item.name} [${item.type}]`);
      } catch (e) {
        CONFIG.logger.error(`Failed to repair modifier effects on "${item?.name}"`, e);
      }
    }
  }
  if (items.length) {
    ui.notifications.info(`Modifier-effect repair: ${items.length} weapon/armour item(s) had a quality or modifier that did not apply correctly; fixed (listed in the console).`);
    console.info(`starwarsffg | modifier-effect repair updated:\n${items.join("\n")}`);
  }
  CONFIG.logger.debug(`repairModifierEffectTargets: scanned ${scanned}, repaired ${items.length}`);
  return { scanned, repaired: items.length, items };
}

async function warnUnsupportedWorld() {
  const content = game.i18n.localize("SWFFG.Migrate.Unsupported.Text");
  DialogV2.wait({
        window: { title: game.i18n.localize("SWFFG.Migrate.Unsupported.Title") },
        classes: ["dialog", "starwarsffg"],
        content: content,
        buttons: [
          {
            action: "ok",
            icon: "fas fa-exclamation",
            label: game.i18n.localize("SWFFG.Migrate.Unsupported.Button"),
            default: true,
          },
        ],
        rejectClose: false,
      });
}
