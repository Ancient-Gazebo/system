/**
 * A systems implementation of the Star Wars RPG by Fantasy Flight Games.
 * Author: Esrin
 * Software License: GNU GPLv3
 */

// Import Modules
import { FFG } from "./swffg-config.js";
import { FFG_ACTOR_DATAMODELS, FFG_ITEM_DATAMODELS } from "./datamodels/index.js";
import { ActorFFG } from "./actors/actor-ffg.js";
import { TokenFFG } from "./tokens/token-ffg.js";
import CombatantFFG, {
  CombatFFG,
  CombatTrackerFFG,
  registerHandleCombatantRemoval,
  updateCombatTracker
} from "./combat-ffg.js";
import { ActiveEffectFFG} from "./active-effects/active-effect-ffg.js";
import { ItemFFG } from "./items/item-ffg.js";
import { ItemSheetFFG } from "./items/item-sheet-ffg.js";
import { ItemSheetFFGV2 } from "./items/item-sheet-ffg-v2.js";
import { ActorSheetFFG } from "./actors/actor-sheet-ffg.js";
import { ActorSheetFFGV2 } from "./actors/actor-sheet-ffg-v2.js";
import { AdversarySheetFFG } from "./actors/adversary-sheet-ffg.js";
import { AdversarySheetFFGV2 } from "./actors/adversary-sheet-ffg-v2.js";
import { DicePoolFFG, RollFFG } from "./dice-pool-ffg.js";
import { GroupManager } from "./groupmanager-ffg.js";
import PopoutEditor from "./popout-editor.js";

import DiceHelpers from "./helpers/dice-helpers.js";
import Helpers from "./helpers/common.js";
import TemplateHelpers from "./helpers/partial-templates.js";
import SkillListImporter from "./importer/skills-list-importer.js";
import DestinyTracker from "./ffg-destiny-tracker.js";
import { defaultSkillList } from "./config/ffg-skillslist.js";
import { skillModifierTypes } from "./config/ffg-modifiers.js";
import SettingsHelpers from "./settings/settings-helpers.js";
import ConditionalEffects from "./helpers/conditional-effects.js";
import {register_crew} from "./helpers/crew.js";
import { registerChatTimestampGuard } from "./helpers/chat-timestamp-guard.js";

// Import Dice Types
import { AbilityDie, BoostDie, ChallengeDie, DifficultyDie, ForceDie, ProficiencyDie, SetbackDie } from "./dice-pool-ffg.js";
import { createFFGMacro, handlesHotbarDrop, updateMacro } from "./helpers/macros.js";
import ItemHelpers from "./helpers/item-helpers.js";
import DataImporter from "./importer/data-importer.js";
import PauseFFG from "./apps/pause-ffg.js";
import FlagMigrationHelpers from "./helpers/flag-migration-helpers.js";
import RollBuilderFFG from "./dice/roll-builder.js";
import CrewSettings from "./settings/crew-settings.js";
import LanguageSettings from "./settings/language-settings.js";
import {register_dice_enricher, register_oggdude_tag_enricher, register_roll_tag_enricher} from "./helpers/journal.js";
import {drawAdversaryCount, drawMinionCount, registerTokenControls} from "./helpers/token.js";
import {promptDispositionChange, registerDispositionControls, setTokenDisposition} from "./helpers/token-disposition.js";
import {handleUpdate, migrateSpeciesInherentEffects, cleanupSpeciesTalentEffects, repairEncumbranceThresholds, repairInherentStatEffects, repairModifierEffectTargets, repairUninstalledModEffects} from "./swffg-migration.js";
import SWAImporter from "./importer/swa-importer.js";
import ActorHelpers, {xpLogUndo} from "./helpers/actor-helpers.js";
import StackHelpers from "./helpers/stack-helpers.js";
import CurrencyManager from "./helpers/currency.js";
import SendCurrency from "./helpers/send-currency.js";
import CurrencySettings from "./settings/currency-settings.js";
import { ApplyDamage } from "./helpers/apply-damage.js";
import { ApplyCrit } from "./helpers/apply-crit.js";
import { registerAttackCardButtons } from "./helpers/attack-card-buttons.js";
import Blast from "./helpers/blast.js";
import IonRules from "./helpers/ion.js";
import { registerChatFollow, registerChatFollowSettings } from "./helpers/chat-follow.js";
import { registerGMBridge, applyToTargetActor } from "./helpers/gm-bridge.js";
import { migrateLegacyScope, promptLegacyScopeMigration } from "./helpers/legacy-scope-migration.js";
import { criticalInjuriesUpTo, repairCriticalTables, setupCriticalTables } from "./helpers/crit-tables.js";
import { registerGlitchSmithIntegration } from "./integrations/glitchsmith.js";
import { registerAutoAnimationsShim } from "./integrations/autoanimations.js";
import { registerCinematicCutInsShim } from "./integrations/cinematic-cut-ins.js";
import { registerMonksCombatDetailsShim } from "./integrations/monks-combat-details.js";
import { registerRipperAbstractionShim } from "./integrations/ripper-system-abstraction.js";
import { registerStylishActionHud } from "./integrations/stylish-action-hud.js";
import PlayingTonight from "./apps/playing-tonight.js";
import { registerChromiumAudioFix } from "./helpers/chromium-audio-fix.js";
import { registerProseMirrorTypingFix } from "./helpers/prosemirror-typing-fix.js";
import { registerSidebarFreezeFix } from "./helpers/sidebar-freeze-fix.js";
import { registerTokenDeltaFix } from "./helpers/token-delta-fix.js";
import { relinkCareers, relinkSpecies, repairCareerSkills } from "./helpers/career-relink.js";
import {register_system_tours} from "./helpers/tours.js";
import CriticalRollerFFG from "./helpers/critical-roller.js";
import TalentTree from "./helpers/talent-tree.js";
import { AE_TYPES } from "./config/ffg-active-effect-types.js";
import RollRequestApp from "./apps/roll-request.js";
import CharacterPilot from "./apps/character-pilot.js";
import DefensePrompt from "./helpers/defense-prompt.js";
import BlockPrompt from "./helpers/block-prompt.js";
import HitTalents from "./helpers/hit-talents.js";
import TalentCards from "./helpers/talent-cards.js";
import RelationshipWeb from "./apps/relationship-web.js";
import SpendResults from "./helpers/spend-results.js";
import PassedDice from "./helpers/passed-dice.js";
import BondInvocation from "./helpers/bond-invocation.js";
import DestinyReroll from "./helpers/destiny-reroll.js";
import ImprovisedDetonation from "./apps/improvised-detonation.js";
import ImprovisedWeapons from "./helpers/improvised-weapons.js";
import DestinySession from "./helpers/destiny-session.js";
import FlynsEcho from "./helpers/flyns-echo.js";
import CareerPowers from "./helpers/career-powers.js";
import SpeciesChoices from "./helpers/species-choices.js";
import AttachmentFit from "./helpers/attachment-fit.js";
import CompetitiveCheck from "./helpers/competitive-check.js";
import { buildReroll, rerollFlags } from "./dice/reroll.js";
import CheckOutcome from "./dice/check-outcome.js";
import TalentOptions from "./helpers/talent-options.js";
import VehiclePilot from "./apps/vehicle-pilot.js";
import CrewActions from "./helpers/crew-actions.js";
import LongRecovery from "./helpers/long-recovery.js";
import { registerCombatCarousel, registerCombatCarouselSettings } from "./apps/combat-carousel.js";
import { registerDefenseSkillSettings } from "./settings/defense-skills-settings.js";
import { registerStatusExpiry } from "./helpers/status-effects.js";
import { bindChatMessage as bindCritAutomationCard, registerCritAutomation, repairCriticalItems } from "./helpers/crit-automation.js";
import { registerToolControls } from "./helpers/tool-controls.js";
import EncounterRecovery from "./helpers/encounter-recovery.js";
import Medicine from "./helpers/medicine.js";
import RangeBands from "./helpers/range-bands.js";
import AttackModifiers from "./helpers/attack-modifiers.js";
import ForcePoints from "./helpers/force-points.js";
import FearCheck from "./apps/fear-check.js";
import Hazards from "./helpers/hazards.js";
import TalentUses from "./helpers/talent-uses.js";
import ItemRules from "./helpers/item-rules.js";
import ItemDamage from "./helpers/item-damage.js";
import Sunder from "./helpers/sunder.js";
import LastStand from "./helpers/last-stand.js";
import Ingenuity from "./helpers/ingenuity.js";
import SharedMemories from "./helpers/shared-memories.js";
import VoiceInMyHead from "./helpers/voice-in-my-head.js";
import { hasAbility } from "./helpers/unique-abilities.js";
import { isCosmeticCybernetic } from "./config/ffg-cosmetic-cybernetics.js";
import TalentAutomation from "./helpers/talent-automation.js";
import TalentCombat, { payDestiny } from "./helpers/talent-combat.js";
import TalentActions from "./helpers/talent-actions.js";
import TalentReactions from "./helpers/talent-reactions.js";
import TalentMystic from "./helpers/talent-mystic.js";
import TalentSpy from "./helpers/talent-spy.js";
import TalentSwashbuckler from "./helpers/talent-swashbuckler.js";
import TalentMisc from "./helpers/talent-misc.js";
import TalentVeterans from "./helpers/talent-veterans.js";
import TalentSeeker from "./helpers/talent-seeker.js";
import TalentUpgrades from "./helpers/talent-upgrades.js";
import GearRules from "./helpers/gear-rules.js";
import Substances from "./helpers/substances.js";
import WeaponTiming from "./helpers/weapon-timing.js";
import ForceEffects from "./helpers/force-effects.js";
import ForceTalents from "./helpers/force-talents.js";
import SignatureAbilities from "./helpers/signature-abilities.js";
import { connectRules } from "./helpers/force-rules.js";
import CharacteristicAbilities from "./helpers/characteristic-abilities.js";
import PcAbilities from "./helpers/pc-abilities.js";
import PcForms from "./helpers/pc-forms.js";
import TalentRerolls from "./helpers/talent-rerolls.js";
import TextTalents from "./helpers/text-talents.js";
import Caretaker from "./helpers/caretaker.js";
import TalentAttacks from "./helpers/talent-attacks.js";
import ForceDuel from "./apps/force-duel.js";
import NpcGenerator from "./apps/npc-generator.js";
import CharacterCreator from "./apps/character-creator.js";
import GmDestiny from "./apps/gm-destiny.js";
import ImportReview from "./apps/import-review.js";
import NpcRefit from "./apps/npc-refit.js";
import { registerCopySync } from "./helpers/copy-sync.js";
import StrainRecovery from "./helpers/strain-recovery.js";
import SpecialAmmo from "./integrations/special-ammo.js";
import BuiltInWeapons from "./helpers/built-in-weapons.js";
import Holsters from "./helpers/holsters.js";

import { GuardedDialogV2 as DialogV2 } from "./helpers/dialog-helpers.js";
import { shownStat } from "./helpers/shown-stat.js";
import Traits from "./helpers/traits.js";

/* -------------------------------------------- */
/*  Foundry VTT Initialization                  */
/* -------------------------------------------- */

async function parseSkillList() {
  const raw = await game.settings.get("starwarsffg", "arraySkillList");
  // Normally already an array; only legacy worlds stored it as a JSON string. Parsing an array
  // unconditionally failed (and logged) on every single load.
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch (e) {
    CONFIG.logger.log("Could not parse custom skill list, returning raw setting");
    return raw;
  }
}

Hooks.on("setup", function (){
  // add dice symbol rendering to the text editor for journal pages
  register_roll_tag_enricher();
  register_oggdude_tag_enricher();
  register_dice_enricher();
  register_system_tours();
});

Hooks.once("init", async function () {
  // before the chat log draws its first cards: their buttons read what a roll has left to spend
  TalentMystic.connect(SpendResults);
  TalentSpy.connect(SpendResults);
  connectRules();
  console.log(`Initializing SWFFG System`);

  // "Damage Breakdown" in the chat-message context menu: the applied-damage card carries the
  // arithmetic in a flag and only whispers it when a GM asks. Registered at init, NOT at ready:
  // the chat sidebar builds its context menu in _onFirstRender during Game#initializeUI(), which
  // runs before the ready hook fires, so a later registration is never seen.
  ApplyDamage.registerContextMenu();
  // The attack card's Apply Damage / Apply Crit buttons, for every copy of the card on the page.
  registerAttackCardButtons();

  // Register GlitchSmith Library integration listeners first, before any await in this handler, so
  // the listeners exist before GlitchSmith fires its registration hooks during its own init.
  registerGlitchSmithIntegration();

  // Stop Automated Animations from throwing on every roll made without a source item
  // (skill checks, initiative, Destiny). No-op when AA is not installed.
  registerAutoAnimationsShim();

  // Stop Cinematic Cut-ins replaying Turn Start cut-ins on every combat update (runs at
  // ready; no-op if the module is absent).
  registerCinematicCutInsShim();
  registerMonksCombatDetailsShim();
  CharacterPilot.registerKeybinding();
  registerRipperAbstractionShim();
  // The action HUD's adapter and Datapad theme (no-op if the module is absent).
  registerStylishActionHud();
  PlayingTonight.register();

  // Chromium sticks at the end of some audio buffers (no loop, no `ended`); trim those by a frame.
  registerChromiumAudioFix();
  registerProseMirrorTypingFix();
  // Chat images still loading must not lock the sidebar's tabs.
  registerSidebarFreezeFix();
  registerTokenDeltaFix();

  // Place our classes in their own namespace for later reference.
  game.ffg = {
    ActorFFG,
    TokenFFG,
    ItemFFG,
    CombatFFG,
    CombatantFFG,
    CombatTrackerFFG,
    RollFFG,
    DiceHelpers,
    RollBuilderFFG,
    addons: {
      PopoutEditor,
    },
    diceterms: [AbilityDie, BoostDie, ChallengeDie, DifficultyDie, ForceDie, ProficiencyDie, SetbackDie],
    ActiveEffectFFG,
    CurrencyManager,
    SendCurrency,
    CriticalRollerFFG,
    migrateSpeciesInherentEffects,
    cleanupSpeciesTalentEffects,
    repairEncumbranceThresholds,
    repairInherentStatEffects,
    repairModifierEffectTargets,
    repairUninstalledModEffects,
    setupCriticalTables,
    migrateLegacyScope,
    // Bulk token disposition, for a hotbar macro: `game.ffg.promptDispositionChange()`.
    promptDispositionChange,
    setTokenDisposition,
    // Table tools, for hotbar macros: `game.ffg.RollRequestApp.open()`, `game.ffg.CharacterPilot.open()`.
    RollRequestApp,
    CharacterPilot,
    SpendResults,
    // `game.ffg.RelationshipWeb.open(actor)` opens the web of Stylish Relationship Tracker bonds, centred on the actor.
    RelationshipWeb,
    // House-rule Destiny Point spends. `game.ffg.DestinySession.reset()` starts a new session's count.
    BondInvocation,
    DestinyReroll,
    DestinySession,
    // `game.ffg.GmDestiny.open(actor)` opens the GM's Destiny Point spends on an NPC.
    GmDestiny,
    // `game.ffg.LastStand.offer(actor)` posts the Surrender / Sacrifice card for a character by hand.
    LastStand,
    // `game.ffg.FlynsEcho.rollSession()` rolls the session's Flyn's Echo (GM).
    FlynsEcho,
    CareerPowers,
    // which ammo a weapon takes, how many rounds are left and whether it may fire: read by FFG Star Wars Enhancements
    // (its item sheet panels and its spending), and `game.ffg.SpecialAmmo.reload(weapon)` for a macro.
    SpecialAmmo,
    // the weapons attachments carry: `game.ffg.BuiltInWeapons.weaponsOf(item)`, `.create(item, attachment)`.
    BuiltInWeapons,
    // what is in an armour's holsters: `game.ffg.Holsters.loadout(armour)`, `.open(armour)`.
    Holsters,
    // `game.ffg.ImprovisedDetonation.open(actor)` opens the explosive builder for a character with the talent.
    ImprovisedDetonation,
    // `game.ffg.ImprovisedWeapons.openAddDialog(actor)` adds an improvised weapon (Table 6-5) to a sheet.
    ImprovisedWeapons,
    // A quality as embedded on an item, with the world's or a compendium's description, icon and modifiers:
    // `await game.ffg.qualityEntry("Accurate", 2, "weapon")` (used by the Crafting Wizard for what it builds;
    // the kind, "weapon" or "armour", picks between "Superior (Weapons)" and "Superior (Armor)").
    qualityEntry: (name, rank, kind) => ImprovisedWeapons._qualityEntry(name, rank, kind),
    // The Active Effects an item built in code is missing for its qualities' and attachments' actor modifiers
    // (a shield's Defensive / Deflection): `await game.ffg.modifierEffects(item)`, as an attachment drop does.
    // `sources` (embedded quality / attachment entries) limits it to those, so rows the item had without an
    // effect stay as they are (the Crafting Wizard's Update Crafted Items adds qualities to edited items).
    modifierEffects: (item, sources) => ItemHelpers.createMissingModifierEffects(item, sources),
    // Recovery: `game.ffg.StrainRecovery.open(actor)`, `game.ffg.Medicine.open(healer)`, and
    // `game.ffg.EncounterRecovery.endEncounter()` to end a narrative encounter (GM).
    StrainRecovery,
    Medicine,
    EncounterRecovery,
    // `game.ffg.RangeBands.measure(tokenA, tokenB)` gives the band between two tokens.
    RangeBands,
    // `game.ffg.FearCheck.start([actor], {level: 3, upgrades: 1, label})`, `game.ffg.Hazards.apply(actor,
    // {kind: "fire", rating: 4})`, `game.ffg.ForceDuel.start()` (two tokens selected or targeted).
    FearCheck,
    Hazards,
    // poisons, drugs and crafted medicine: `game.ffg.Substances.expose(actor, {name, spec, doses: 1})`;
    // `game.ffg.criticalInjuriesUpTo(2)` names the Critical Injuries of Average severity or lower (Crafting Helper)
    Substances,
    criticalInjuriesUpTo,
    // checks that apply their own result, taken back and applied anew on a reroll: modules name theirs with
    // `game.ffg.CheckOutcome.define(type, fn)` and open the roll dialog with `outcome: {type, data}` (Crafting Helper).
    CheckOutcome,
    ForceDuel,
    // `game.ffg.NpcGenerator.open()` opens the minion / rival / nemesis builder.
    NpcGenerator,
    // `game.ffg.CharacterCreator.open(actor)` opens the step-by-step creator on a character.
    CharacterCreator,
    // `game.ffg.ImportReview.open()` lists the copies an OggDude import left out of date (GM).
    ImportReview,
    // `game.ffg.NpcRefit.open()` brings the items of older NPCs up to date, keeping their numbers (GM).
    NpcRefit,
    // `game.ffg.PlayingTonight.open()` picks whose cards the Stylish Action HUD shows this session (GM).
    PlayingTonight,
    ForcePoints,
    ForceEffects,
    TalentUses,
    // item damage and repair, and the rules crafted items carry (helpers/item-damage.js, helpers/item-rules.js)
    ItemDamage,
    ItemRules,
    // unique abilities automated by name: `game.ffg.hasUniqueAbility(actor, "Knick Knacks")`,
    // `game.ffg.Ingenuity.prompt(actor, item)` (Add Hard Point)
    hasUniqueAbility: hasAbility,
    // the cosmetic cybernetics, which the Crafting Wizard crafts without its improvements table
    isCosmeticCybernetic,
    CharacteristicAbilities,
    PcAbilities,
    PcForms,
    Ingenuity,
    // `await game.ffg.applyToTargetActor(actor, op)`: a write to an actor the user may not own, through the active GM
    applyToTargetActor,
    // `await game.ffg.payDestiny(actor)`: one Destiny Point for that actor (players ask the active GM)
    payDestiny,
    AttackModifiers,
    // Ion house rules: `game.ffg.IonRules.repair(actor, item)`, `game.ffg.IonRules.state(actor)`.
    IonRules,
    // Critical item and table repairs (run by the 4.0.7 / 4.0.8 migrations; safe to run again).
    repairCriticalItems,
    repairCriticalTables,
    // Repoint careers at the imported specializations and signature abilities, and species at their
    // talents, as the importer does after an import: `await game.ffg.relinkCareers()`,
    // `await game.ffg.relinkSpecies()`.
    relinkCareers,
    relinkSpecies,
    // Fix career skills stored as OggDude names on careers and specializations: `await game.ffg.repairCareerSkills()`.
    repairCareerSkills,
  };

  // The Token scene controls are built once, before the `ready` hook, so this has to be registered
  // during init or the button never appears.
  registerDispositionControls();
  registerToolControls();
  // The NPC Generator's Actors directory button; the sidebar is drawn before `ready`.
  NpcGenerator.register();
  CharacterCreator.register();
  // The import review's settings (the last run, entries deleted from import compendiums) and the hooks
  // that record those deletions.
  registerCopySync();

  // Define custom log prefix and logger
  CONFIG.module = "Starwars FFG";
  CONFIG.logger = Helpers.logger;

  // Define custom Entity classes. This will override the default Actor
  // to instead use our extended version.
  CONFIG.Actor.documentClass = ActorFFG;
  CONFIG.Item.documentClass = ItemFFG;
  CONFIG.ActiveEffect.documentClass = ActiveEffectFFG;

  // Register faithful system DataModels. These mirror the historical template.json
  // shapes field-for-field (dynamic maps -> ObjectField), so registering them is
  // non-lossy for existing data while enabling typed access and per-type schemas.
  CONFIG.Actor.dataModels = foundry.utils.mergeObject(CONFIG.Actor.dataModels ?? {}, FFG_ACTOR_DATAMODELS);
  CONFIG.Item.dataModels = foundry.utils.mergeObject(CONFIG.Item.dataModels ?? {}, FFG_ITEM_DATAMODELS);

  // we do not want the legacy active effect transfer mode
  // also, reeeeeeeeeeeeeeeee
  CONFIG.ActiveEffect.legacyTransferral = false;

  // Define custom Roll class
  CONFIG.Dice.rolls.push(CONFIG.Dice.rolls[0]);
  CONFIG.Dice.rolls[0] = RollFFG;

  // Define DiceTerms
  CONFIG.Dice.terms["a"] = AbilityDie;
  CONFIG.Dice.terms["b"] = BoostDie;
  CONFIG.Dice.terms["c"] = ChallengeDie;
  CONFIG.Dice.terms["i"] = DifficultyDie;
  CONFIG.Dice.terms["f"] = ForceDie;
  CONFIG.Dice.terms["p"] = ProficiencyDie;
  CONFIG.Dice.terms["s"] = SetbackDie;

  // Give global access to FFG config.
  CONFIG.FFG = FFG;

  // TURN ON OR OFF HOOK DEBUGGING
  CONFIG.debug.hooks = false;

  CONFIG.ui.pause = PauseFFG;


  // Enable debug messages in console
  game.settings.register("starwarsffg", "enableDebug", {
    name: game.i18n.localize("SWFFG.EnableDebug"),
    hint: game.i18n.localize("SWFFG.EnableDebugHint"),
    scope: "world",
    config: true,
    default: false,
    type: Boolean,
  });

  game.settings.register("starwarsffg", "confirmItemDelete", {
    name: game.i18n.localize("SWFFG.Settings.ConfirmItemDelete.Name"),
    hint: game.i18n.localize("SWFFG.Settings.ConfirmItemDelete.Hint"),
    scope: "client",
    config: true,
    default: true,
    type: Boolean,
  });

   /**
   * Register statuses to add
   */
  game.settings.register("starwarsffg", "additionalStatuses", {
    name: game.i18n.localize("SWFFG.Settings.AdditionalStatuses.Name"),
    hint: game.i18n.localize("SWFFG.Settings.AdditionalStatuses.Hint"),
    scope: "world",
    config: false,
    default: "[]",
    type: String,
    onChange: (rule) => window.location.reload()
  });

  // register turn marker reconfigurator
  game.settings.register("starwarsffg", "configuredTurnMarker", {
    name: "configuredTurnMarker",
    hint: "configuredTurnMarker",
    scope: "world",
    config: false,
    default: false,
    type: Boolean,
  });

  // Override the default Token _drawBar function to allow for FFG style wound and strain values.
  foundry.canvas.placeables.Token.prototype._drawBar = function (number, bar, data) {
    let val = Number(data.value);
    // FFG style behaviour for wounds and strain.
    let aboveThreshold = 0;
    if (data.attribute === "stats.wounds" || data.attribute === "stats.strain" || data.attribute === "stats.hullTrauma" || data.attribute === "stats.systemStrain") {
      val = Number(data.max - data.value);
      aboveThreshold = Math.max(data.value - data.max, 0);
    }

    // draw the empty bar
    let h = Math.max(canvas.dimensions.size / 12, 8);
    bar.clear()
      .beginFill(0x000000, 0.5)
      .lineStyle(2, 0x000000, 0.9)
      .drawRoundedRect(0, 0, this.w, h, 3);
    let startX = 1;
    let startY = 1;

    const colors = {
      "stats.wounds": {
        ok: game.settings.get("starwarsffg", "ui-token-healthy"),
        damaged: game.settings.get("starwarsffg", "ui-token-wounded"),
        overDamaged: game.settings.get("starwarsffg", "ui-token-overwounded"),
      },
      "stats.hullTrauma": {
        ok: game.settings.get("starwarsffg", "ui-token-healthy"),
        damaged: game.settings.get("starwarsffg", "ui-token-wounded"),
        overDamaged: game.settings.get("starwarsffg", "ui-token-overwounded"),
      },
      "stats.strain": {
        ok: game.settings.get("starwarsffg", "ui-token-stamina-ok"),
        damaged: game.settings.get("starwarsffg", "ui-token-stamina-damaged"),
        overDamaged: game.settings.get("starwarsffg", "ui-token-stamina-over"),
      },
      "stats.systemStrain": {
        ok: game.settings.get("starwarsffg", "ui-token-stamina-ok"),
        damaged: game.settings.get("starwarsffg", "ui-token-stamina-damaged"),
        overDamaged: game.settings.get("starwarsffg", "ui-token-stamina-over"),
      },
    }

    if (["stats.wounds", "stats.hullTrauma", "stats.strain", "stats.systemStrain"].includes(data.attribute)) {
      if (aboveThreshold > 0) {
        // render the above-threshold portion of the bar
        let abovePct = Math.min(aboveThreshold / data.max, 1);
        bar
        .beginFill(colors[data.attribute]["overDamaged"], 0.8)
        .lineStyle(1, 0x000000, 0.8)
        .drawRoundedRect(startX, startY, abovePct * (this.w - 2), h - 2, 2);
        // render the rest as wounds
        startX = abovePct * (this.w - 2) + 1;
        let remainingLength = this.w  - abovePct * (this.w - 2) - 2;
        bar
        .beginFill(colors[data.attribute]["damaged"], 0.8)
        .lineStyle(1, 0x000000, 0.8)
        .drawRoundedRect(startX, startY, remainingLength, h - 2, 2);
      } else {
        // render healthy and then unhealthy portions of the bar
        let woundedPct = Math.min((data.max - data.value) / data.max, 1);
        bar
        .beginFill(colors[data.attribute]["ok"], 0.8)
        .lineStyle(1, 0x000000, 0.8)
        .drawRoundedRect(startX, startY, woundedPct * (this.w - 2), h - 2, 2);
        // remaining health
        startX = woundedPct * (this.w - 2) + 1;
        let remainingLength = this.w - woundedPct * (this.w - 2) - 2;
        bar
        .beginFill(colors[data.attribute]["damaged"], 0.8)
        .lineStyle(1, 0x000000, 0.8)
        .drawRoundedRect(startX, startY, remainingLength, h - 2, 2);
      }
    } else {
      // render normally
      const pct = Math.clamp(val, 0, data.max) / data.max;
      let color = number === 0 ? [1 - pct / 2, pct, 0] : [0.5 * pct, 0.7 * pct, 0.5 + pct / 2];
      bar
      .beginFill(PIXI.utils.rgb2hex(color), 0.8)
      .lineStyle(1, 0x000000, 0.8)
      .drawRoundedRect(1, 1, pct * (this.w - 2), h - 2, 2);
    }

    // Set position
    let posY = number === 0 ? this.h - h : 0;
    bar.position.set(0, posY);
  };

  // Load character templates so that dynamic skills lists work correctly
  await foundry.applications.handlebars.loadTemplates(["systems/starwarsffg/templates/actors/ffg-character-sheet.html", "systems/starwarsffg/templates/actors/ffg-minion-sheet.html"]);

  SettingsHelpers.initLevelSettings();

  // Table tools: their settings, and the one listener that has to exist before any chat arrives.
  registerDefenseSkillSettings();
  NpcRefit.register();
  SpendResults.registerSettings();
  DestinySession.registerSettings();
  FlynsEcho.registerSettings();
  BondInvocation.registerSettings();
  RelationshipWeb.registerSettings();
  DestinyReroll.registerSettings();
  DestinyReroll.registerContextMenu();
  TalentRerolls.registerContextMenu();
  TextTalents.registerContextMenu();
  VoiceInMyHead.registerContextMenu();
  BondInvocation.registerContextMenu();
  registerCombatCarouselSettings();
  registerChatFollowSettings();
  EncounterRecovery.registerSettings();
  RangeBands.registerSettings();
  RangeBands.registerSceneConfig();
  RollRequestApp.register();

  const uitheme = game.settings.get("starwarsffg", "ui-uitheme");

  switch (uitheme) {
    case "mandar": {
      $('link[href*="styles/starwarsffg.css"]').prop("disabled", true);
      $("head").append('<link href="systems/starwarsffg/styles/mandar.css" rel="stylesheet" type="text/css" media="all">');
      break;
    }
    default: {
      $('link[href*="styles/starwarsffg.css"]').prop("disabled", false);
    }
  }

  /**
   * Register default XP spend notification
   */
  game.settings.register("starwarsffg", "notifyOnXpSpend", {
    name: game.i18n.localize("SWFFG.Settings.Purchase.Notify.Name"),
    hint: game.i18n.localize("SWFFG.Settings.Purchase.Notify.Hint"),
    scope: "world",
    config: false,
    default: true,
    type: Boolean,
  });

  /**
   * Register the option to use generic slots for combat
   */
  game.settings.register("starwarsffg", "useGenericSlots", {
    name: game.i18n.localize("SWFFG.Settings.UseGenericSlots.Name"),
    hint: game.i18n.localize("SWFFG.Settings.UseGenericSlots.Hint"),
    scope: "world",
    config: false,
    default: true,
    type: Boolean,
    onChange: (rule) => window.location.reload()
  });

  if (game.settings.get("starwarsffg", "useGenericSlots")) {
    CONFIG.ui.combat = CombatTrackerFFG;
    CONFIG.Combat.documentClass = CombatFFG;
    CONFIG.Combatant.documentClass = CombatantFFG;
    // override the token placeable object so we can control turn indicators
    CONFIG.Token.objectClass = TokenFFG;
    // a player releasing their own initiative slot claim asks the active GM to write it
    if (CONFIG.queries) CONFIG.queries[CombatFFG.RELEASE_CLAIM_QUERY] = CombatFFG.onReleaseClaimQuery.bind(CombatFFG);
  }

  /**
   * Register action to take when a user removes a combatant from combat
   */
  game.settings.register("starwarsffg", "removeCombatantAction", {
    name: game.i18n.localize("SWFFG.Settings.RemoveCombatantAction.Name"),
    hint: game.i18n.localize("SWFFG.Settings.RemoveCombatantAction.Hint"),
    scope: "world",
    config: false,
    default: "combatant_only",
    type: String,
    choices: {
      combatant_only: game.i18n.localize("SWFFG.Settings.RemoveCombatantAction.CombatantOnly"),
      last_slot: game.i18n.localize("SWFFG.Settings.RemoveCombatantAction.LastSlot"),
      prompt: game.i18n.localize("SWFFG.Settings.RemoveCombatantAction.Prompt"),
    },
  });

  /**
   * Register the max value for characteristics and skills
   */
  game.settings.register("starwarsffg", "maxAttribute", {
    name: game.i18n.localize("SWFFG.Settings.maxAttribute.Name"),
    hint: game.i18n.localize("SWFFG.Settings.maxAttribute.Hint"),
    scope: "world",
    config: false,
    default: 7,
    type: Number,
  });
  game.settings.register("starwarsffg", "maxSkill", {
    name: game.i18n.localize("SWFFG.Settings.maxSkill.Name"),
    hint: game.i18n.localize("SWFFG.Settings.maxSkill.Hint"),
    scope: "world",
    config: false,
    default: 6,
    type: Number,
  });

  /**
   * Register compendiums for sources for purchasing and character creation
   */
  game.settings.register("starwarsffg", "specializationCompendiums", {
    name: game.i18n.localize("SWFFG.Settings.Purchase.Specialization.Name"),
    hint: game.i18n.localize("SWFFG.Settings.Purchase.Specialization.Hint"),
    scope: "world",
    config: false,
    default: "world.oggdudespecializations",
    type: String,
  });
  game.settings.register("starwarsffg", "signatureAbilityCompendiums", {
    name: game.i18n.localize("SWFFG.Settings.Purchase.SignatureAbility.Name"),
    hint: game.i18n.localize("SWFFG.Settings.Purchase.SignatureAbility.Hint"),
    scope: "world",
    config: false,
    default: "world.oggdudesignatureabilities",
    type: String,
  });
  game.settings.register("starwarsffg", "forcePowerCompendiums", {
    name: game.i18n.localize("SWFFG.Settings.Purchase.ForcePower.Name"),
    hint: game.i18n.localize("SWFFG.Settings.Purchase.ForcePower.Hint"),
    scope: "world",
    config: false,
    default: "world.oggdudeforcepowers",
    type: String,
  });
  game.settings.register("starwarsffg", "talentCompendiums", {
    name: game.i18n.localize("SWFFG.Settings.Purchase.Talent.Name"),
    hint: game.i18n.localize("SWFFG.Settings.Purchase.Talent.Hint"),
    scope: "world",
    config: false,
    default: "",
    type: String,
  });
  // defense dice setting
  game.settings.register("starwarsffg", "useDefense", {
    name: game.i18n.localize("SWFFG.Settings.UseDefense.Name"),
    hint: game.i18n.localize("SWFFG.Settings.UseDefense.Hint"),
    scope: "client",
    config: false,
    default: true,
    type: Boolean,
  });
   /**
   * Register roll simulation mode
   */
  game.settings.register("starwarsffg", "displaySimulation", {
    name: game.i18n.localize("SWFFG.Settings.Simulate.Name"),
    hint: game.i18n.localize("SWFFG.Settings.Simulate.Hint"),
    scope: "world",
    config: false,
    default: "GM",
    type: String,
    choices: {
      GM: game.i18n.localize("SWFFG.Settings.Simulate.GM"),
      All: game.i18n.localize("SWFFG.Settings.Simulate.All"),
      None: game.i18n.localize("SWFFG.Settings.Simulate.None"),
    },
  });
  game.settings.register("starwarsffg", "rollSimulation", {
    name: game.i18n.localize("SWFFG.Settings.SimulateCount.Name"),
    hint: game.i18n.localize("SWFFG.Settings.SimulateCount.Hint"),
    scope: "world",
    config: false,
    default: 10000,
    type: Number,
  });

  /**
   * Set an initiative formula for the system
   * @type {String}
   */
  // Register initiative rule
  game.settings.register("starwarsffg", "initiativeRule", {
    name: game.i18n.localize("SWFFG.InitiativeMode"),
    hint: game.i18n.localize("SWFFG.InitiativeModeHint"),
    scope: "world",
    config: false,
    default: "v",
    type: String,
    choices: {
      v: game.i18n.localize("SWFFG.SkillsNameVigilance"),
      c: game.i18n.localize("SWFFG.SkillsNameCool"),
    },
    onChange: (rule) => _setffgInitiative(rule),
  });
  _setffgInitiative(game.settings.get("starwarsffg", "initiativeRule"));

  function _setffgInitiative(initMethod) {
    let formula;
    switch (initMethod) {
      case "v":
        formula = "Vigilance";
        break;

      case "c":
        formula = "Cool";
        break;
    }

    CONFIG.Combat.initiative = {
      formula: formula,
      decimals: 2,
    };
    foundry.applications.instances.get("group-manager")?.render();
  }

  async function gameSkillsList() {
    game.settings.registerMenu("starwarsffg", "addskilltheme", {
      name: game.i18n.localize("SWFFG.SettingsSkillListImporter"),
      label: game.i18n.localize("SWFFG.SettingsSkillListImporterLabel"),
      hint: game.i18n.localize("SWFFG.SettingsSkillListImporterHint"),
      icon: "fas fa-file-import",
      type: SkillListImporter,
      restricted: true,
    });

    game.settings.register("starwarsffg", "addskilltheme", {
      name: "Item Importer",
      scope: "world",
      default: {},
      config: false,
      type: Object,
    });

    game.settings.register("starwarsffg", "arraySkillList", {
      name: "Skill List",
      scope: "world",
      default: defaultSkillList,
      config: false,
      type: Object,
      onChange: SettingsHelpers.debouncedReload,
    });

    let skillList = await parseSkillList();
    try {
      CONFIG.FFG.alternateskilllists = skillList;

      let skillChoices = {};

      skillList.forEach((list) => {
        skillChoices[list.id] = list.id;
      });

      game.settings.register("starwarsffg", "skilltheme", {
        name: game.i18n.localize("SWFFG.SettingsSkillTheme"),
        hint: game.i18n.localize("SWFFG.SettingsSkillThemeHint"),
        scope: "world",
        config: false,
        default: "starwars",
        type: String,
        onChange: SettingsHelpers.debouncedReload,
        choices: skillChoices,
      });

      if (game.settings.get("starwarsffg", "skilltheme") !== "starwars") {
        const altSkills = JSON.parse(JSON.stringify(CONFIG.FFG.alternateskilllists.find((list) => list.id === game.settings.get("starwarsffg", "skilltheme")).skills));

        let skills = {};
        Object.keys(altSkills).forEach((skillKey) => {
          if (altSkills?.[skillKey]?.value) {
            skills[skillKey] = { ...altSkills[skillKey] };
          } else {
            skills[skillKey] = { value: skillKey, ...altSkills[skillKey] };
          }
        });

        const sorted = Object.keys(skills).sort(function (a, b) {
          const x = game.i18n.localize(skills[a].label);
          const y = game.i18n.localize(skills[b].label);

          return x < y ? -1 : x > y ? 1 : 0;
        });

        let ordered = {};
        sorted.forEach((skill) => {
          ordered[skill] = skills[skill];
        });

        CONFIG.FFG.skills = ordered;
        skillModifierTypes.forEach((modType) => {
          CONFIG.FFG.allowableModifierChoices[modType] = foundry.utils.duplicate(ordered);
        });
      }
    } catch (err) {
      console.error(err);
    }

    Hooks.on("createActor", (actor, _options, userId) => {
      if (userId !== game.user.id) return;
      if (actor.type !== "vehicle" && actor.type !== "homestead") {
        if (CONFIG.FFG?.alternateskilllists?.length) {
          let skilllist = game.settings.get("starwarsffg", "skilltheme");
          try {
            let skills = JSON.parse(JSON.stringify(CONFIG.FFG.alternateskilllists.find((list) => list.id === skilllist)));
            CONFIG.logger.log(`Applying skill theme ${skilllist} to actor`);

            if (!actor?.flags?.starwarsffg?.hasOwnProperty('ffgimportid') && JSON.stringify(Object.keys(skills.skills).sort()) !== JSON.stringify(Object.keys(actor.system.skills).sort())) {
              // only apply the skills if it wasn't an imported actor and the skills loaded are not the same;
              // never over those it already has: a copy of an actor with a custom skill lost all its ranks
              const own = actor._source.system.skills ?? {};
              const missing = Object.fromEntries(Object.entries(skills.skills).filter(([key]) => !(key in own)));
              if (Object.keys(missing).length) {
                actor.update({ system: { skills: missing } }).catch((err) => CONFIG.logger.warn(err));
              }
            }
          } catch (err) {
            CONFIG.logger.warn(err);
          }
        }
      }
    });

    Hooks.on("updateToken", async (tokenDocument, options, diffData, tokenId) => {
      if (Object.keys(options).includes('hidden')) {
        updateCombatTracker();
      }
      // The tracker groups its slots by side, on every client. Debounced: Set Disposition changes many
      // tokens at once, and this hook runs for each.
      if ("disposition" in options && tokenDocument.combatant) {
        game.combat.debounceRender();
      }
    });

    Hooks.on("preCreateCombatant", (combatant, context, options, combatantId) => {
      // The combatant's own encounter: `game.combat` is null while an encounter is being set up
      // with nothing viewed yet (the first combatants of a new encounter), which threw an unhandled
      // rejection per combatant. Not awaited - core ignores a pre-hook's promise anyway.
      combatant.parent?.handleCombatantAddition?.(combatant, context, options, combatantId);
    });
    CONFIG.FFG.preCombatDelete = Hooks.on("preDeleteCombatant", registerHandleCombatantRemoval);
  }

  await gameSkillsList();

  FFG.configureDice();
  FFG.configureVehicleRange();

  // define custom status effects
    const allSkillChanges = {
      boost: [],
      setback: [],
      upgrade: [],
      upgradeDifficulty: [],
      success: [],
      advantage: [],
      failure: [],
      threat: [],
      difficulty: [],
      light: [],
      dark: [],
    };
    for (const skill of Object.keys(CONFIG.FFG.skills)) {
      allSkillChanges['boost'].push({
        key: `system.skills.${skill}.boost`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['setback'].push({
        key: `system.skills.${skill}.setback`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['upgrade'].push({
        key: `system.skills.${skill}.upgrades`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['upgradeDifficulty'].push({
        key: `system.skills.${skill}.upgradeDifficulty`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['success'].push({
        key: `system.skills.${skill}.success`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['advantage'].push({
        key: `system.skills.${skill}.advantage`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['failure'].push({
        key: `system.skills.${skill}.failure`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['threat'].push({
        key: `system.skills.${skill}.threat`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['difficulty'].push({
        key: `system.skills.${skill}.difficulty`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['light'].push({
        key: `system.skills.${skill}.light`,
        type: AE_TYPES.ADD,
        value: "1",
      });
      allSkillChanges['dark'].push({
        key: `system.skills.${skill}.dark`,
        type: AE_TYPES.ADD,
        value: "1",
      });
    }

    // set up our own statuses — FFG-specific statuses first (dice statuses for the
    // next check, then for the whole combat, then FFG conditions); the generic
    // D&D-style markers follow below. All dice statuses use ADD-mode changes and
    // `system.duration` markers, which is what the roll builder's one-time cleanup
    // and the Status Icon Counters stack scaling (ActiveEffectFFG.apply) key off.
    CONFIG.statusEffects = [];

    // FFG dice statuses — next check (consumed after one roll)
    CONFIG.statusEffects.push({
      id: "starwarsffg-boost-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/blue.png`,
      name: "SWFFG.Status.Boost.Next",
      changes: allSkillChanges['boost'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-setback-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/black.png`,
      name: "SWFFG.Status.Setback.Next",
      changes: allSkillChanges['setback'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-upgrade-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/yellow.png`,
      name: "SWFFG.Status.Upgrade.Next",
      changes: allSkillChanges['upgrade'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-upgrade-difficulty-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/red.png`,
      name: "SWFFG.Status.UpgradeDifficulty.Next",
      changes: allSkillChanges['upgradeDifficulty'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-success-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/success.png`,
      name: "SWFFG.Status.Success.Next",
      changes: allSkillChanges['success'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-failure-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/failure.png`,
      name: "SWFFG.Status.Failure.Next",
      changes: allSkillChanges['failure'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-advantage-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/advantage.png`,
      name: "SWFFG.Status.Advantage.Next",
      changes: allSkillChanges['advantage'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-threat-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/threat.png`,
      name: "SWFFG.Status.Threat.Next",
      changes: allSkillChanges['threat'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-difficulty-once",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/purple.png`,
      name: "SWFFG.Status.Difficulty.Next",
      changes: allSkillChanges['difficulty'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "once",
        },
      }
    });
    // Flyn's Echo (ids from its old name, Pull of the Force): a Light/Dark pip on the next check
    // that includes Force dice - a Force power check, or one combined with a skill check. No changes:
    // the roll dialog lays the pip over such a pool and the roll uses the status up, so an ordinary
    // check neither shows it nor consumes it (helpers/flyns-echo.js).
    CONFIG.statusEffects.push({
      id: "starwarsffg-pull-force-dark",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/darkside.png`,
      name: "SWFFG.Status.PullOfTheForce.Dark",
      changes: [],
      flags: {
        starwarsffg: {
          duration: "forcePower",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-pull-force-light",
      img: `systems/starwarsffg/images/dice/${CONFIG.FFG.theme}/lightside.png`,
      name: "SWFFG.Status.PullOfTheForce.Light",
      changes: [],
      flags: {
        starwarsffg: {
          duration: "forcePower",
        },
      }
    });

    // FFG dice statuses — this combat
    CONFIG.statusEffects.push({
      id: "starwarsffg-boost-combat",
      img: `systems/starwarsffg/images/status/blue.png`,
      name: "SWFFG.Status.Boost.Combat",
      changes: allSkillChanges['boost'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-setback-combat",
      img: `systems/starwarsffg/images/status/black.png`,
      name: "SWFFG.Status.Setback.Combat",
      changes: allSkillChanges['setback'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-upgrade-combat",
      img: `systems/starwarsffg/images/status/yellow.png`,
      name: "SWFFG.Status.Upgrade.Combat",
      changes: allSkillChanges['upgrade'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-upgrade-difficulty-combat",
      img: `systems/starwarsffg/images/status/red.png`,
      name: "SWFFG.Status.UpgradeDifficulty.Combat",
      changes: allSkillChanges['upgradeDifficulty'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-success-combat",
      img: `systems/starwarsffg/images/status/success.png`,
      name: "SWFFG.Status.Success.Combat",
      changes: allSkillChanges['success'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-failure-combat",
      img: `systems/starwarsffg/images/status/failure.png`,
      name: "SWFFG.Status.Failure.Combat",
      changes: allSkillChanges['failure'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-advantage-combat",
      img: `systems/starwarsffg/images/status/advantage.png`,
      name: "SWFFG.Status.Advantage.Combat",
      changes: allSkillChanges['advantage'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-threat-combat",
      img: `systems/starwarsffg/images/status/threat.png`,
      name: "SWFFG.Status.Threat.Combat",
      changes: allSkillChanges['threat'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-difficulty-combat",
      img: `systems/starwarsffg/images/status/purple.png`,
      name: "SWFFG.Status.Difficulty.Combat",
      changes: allSkillChanges['difficulty'],
      // V14's strict ActiveEffectTypeDataModel strips unknown `system` keys, so the
      // per-roll/per-combat duration marker lives in flags (free-form) to survive creation.
      flags: {
        starwarsffg: {
          duration: "combat",
        },
      }
    });

    // FFG conditions
    CONFIG.statusEffects.push({
      id: "starwarsffg-disoriented",
      img: "systems/starwarsffg/images/status/disoriented.svg",
      name: "SWFFG.Status.Disoriented",
      changes: allSkillChanges['setback'],
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-immobilized",
      img: "systems/starwarsffg/images/status/immobilized.svg",
      name: "SWFFG.Status.Immobilized",
      changes: [],
    });
    CONFIG.statusEffects.push({
      // Renamed from "Staggered"; id kept for backward-compat with existing applied effects.
      id: "starwarsffg-staggered",
      img: "icons/svg/falling.svg",
      name: "SWFFG.Status.Prone",
      changes: [],
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-heavy-cover",
      img: "icons/equipment/shield/buckler-wooden-boss-lightning.webp",
      name: "SWFFG.Status.Cover.Heavy",
      changes: [
        {
          key: "system.stats.defence.melee",
          type: AE_TYPES.ADD,
          value: "2",
        },
        {
          key: "system.stats.defence.ranged",
          type: AE_TYPES.ADD,
          value: "2",
        },
      ],
    });
    // The two maneuvers the Character Pilot applies as statuses. Registered as ordinary statuses so
    // a GM can also toggle them from the Token HUD, and so the defence dice the roll builder reads
    // off a target need no special case.
    CONFIG.statusEffects.push({
      id: "starwarsffg-cover",
      img: "icons/svg/shield.svg",
      name: "SWFFG.Status.Cover.Light",
      changes: [
        {
          key: "system.stats.defence.ranged",
          type: AE_TYPES.ADD,
          value: "1",
        },
      ],
    });
    // Concealment (darkness, smoke, tall grass): each stack is a setback die on ranged attacks at the
    // character (read off the target by helpers/attack-modifiers.js) and a boost on its own Stealth.
    CONFIG.statusEffects.push({
      id: "starwarsffg-concealed",
      img: "icons/svg/cowled.svg",
      name: "SWFFG.Status.Concealed",
      changes: AttackModifiers.concealedChanges(CONFIG.FFG.skills, AE_TYPES.ADD),
      flags: { starwarsffg: { stackable: true } },
    });
    // Guarded Stance: +1 melee defence, and a setback on the character's own combat checks.
    CONFIG.statusEffects.push({
      id: "starwarsffg-guarded-stance",
      img: "icons/svg/holy-shield.svg",
      name: "SWFFG.Status.GuardedStance",
      changes: [
        {
          key: "system.stats.defence.melee",
          type: AE_TYPES.ADD,
          value: "1",
        },
        ...Object.entries(CONFIG.FFG.skills)
          .filter(([, skill]) => skill?.type === "Combat")
          .map(([skill]) => ({
            key: `system.skills.${skill}.setback`,
            type: AE_TYPES.ADD,
            value: "1",
          })),
      ],
    });
    // Talents that make the character harder to hit (Dodge, Sense's Control upgrade, a pilot's
    // evasive flying): each stack upgrades the difficulty of attacks of one kind made at whoever
    // carries the status. They have no changes - the roll builder reads them off the target
    // (DiceHelpers.getDefenseUpgrades) - and they stack, so the Status Icon Counters badge (or the
    // Character Pilot's stepper) is the number of upgrades.
    CONFIG.statusEffects.push({
      id: "starwarsffg-upgrade-ranged-attacks",
      img: "icons/magic/defensive/barrier-shield-dome-deflect-blue.webp",
      name: "SWFFG.Status.UpgradeAttacks.Ranged",
      changes: [],
      flags: { starwarsffg: { stackable: true } },
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-upgrade-melee-attacks",
      img: "icons/skills/melee/swords-parry-block-blue.webp",
      name: "SWFFG.Status.UpgradeAttacks.Melee",
      changes: [],
      flags: { starwarsffg: { stackable: true } },
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-upgrade-all-attacks",
      img: "icons/magic/defensive/illusion-evasion-echo-purple.webp",
      name: "SWFFG.Status.UpgradeAttacks.All",
      changes: [],
      flags: { starwarsffg: { stackable: true } },
    });
    // Starship maneuvers and actions (apps/vehicle-pilot.js). No changes: the roll builder reads them
    // off the attacking and the attacked vehicle (DiceHelpers.getDefenseUpgrades / getAbilityUpgrades).
    CONFIG.statusEffects.push({
      id: "starwarsffg-evasive-maneuvers",
      img: "icons/svg/wingfoot.svg",
      name: "SWFFG.Status.EvasiveManeuvers",
      changes: [],
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-stay-on-target",
      img: "icons/svg/target.svg",
      name: "SWFFG.Status.StayOnTarget",
      changes: [],
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-gained-advantage",
      img: "icons/svg/upgrade.svg",
      name: "SWFFG.Status.GainedAdvantage",
      changes: [],
    });
    CONFIG.statusEffects.push({
      id: "starwarsffg-defeated",
      img: "systems/starwarsffg/images/status/defeated.svg",
      name: "SWFFG.Status.Defeated",
      changes: [],
    });

    // The Token HUD sorts its icons by `order` and only falls back to the localized
    // title when two entries tie, so leaving every status at the default order 0 let
    // core alphabetize the whole list and interleave the FFG statuses with the generic
    // markers below. Stamp an ascending order on everything registered so far: the FFG
    // statuses stay first, in the deliberate order above (next-check dice, then combat
    // dice, then FFG conditions), instead of being scattered by name. The values are
    // negative so the FFG block also stays ahead of any status a module registers
    // without an order of its own, which core reads as 0.
    const ffgStatusCount = CONFIG.statusEffects.length;
    CONFIG.statusEffects.forEach((status, index) => {
      status.order = index - ffgStatusCount;
    });
    // Everything that is not an FFG status sorts after them. The generic markers all
    // share one order value so core's title tiebreak alphabetizes them among themselves;
    // user-defined statuses sort last again, unless they declare their own order.
    const GENERIC_STATUS_ORDER = 1000;
    const CUSTOM_STATUS_ORDER = 2000;

    // Generic condition markers (Foundry-default / D&D-5e-style). These are cosmetic icon
    // markers only (no Active Effect changes) except where wired via specialStatusEffects below.
    // Icons reference Foundry's bundled core icon library (icons/svg/*, icons/magic/*).
    const genericConditions = [
      { id: "bleeding",     img: "icons/svg/blood.svg",         name: "SWFFG.Status.Bleeding" },
      { id: "blinded",      img: "icons/svg/blind.svg",         name: "SWFFG.Status.Blinded" },
      { id: "burning",      img: "icons/svg/fire.svg",          name: "SWFFG.Status.Burning" },
      { id: "charmed",      img: "icons/magic/control/hypnosis-mesmerism-pendulum.webp", name: "SWFFG.Status.Charmed" },
      { id: "frightened",   img: "icons/svg/terror.svg",        name: "SWFFG.Status.Frightened" },
      { id: "diseased",     img: "icons/svg/biohazard.svg",     name: "SWFFG.Status.Diseased" },
      { id: "flying",       img: "icons/svg/wing.svg",          name: "SWFFG.Status.Flying" },
      { id: "hovering",     img: "icons/svg/up.svg",            name: "SWFFG.Status.Hovering" },
      { id: "grappled",     img: "icons/svg/trap.svg",          name: "SWFFG.Status.Grappled" },
      { id: "restrained",   img: "icons/svg/net.svg",           name: "SWFFG.Status.Restrained" },
      { id: "invisible",    img: "icons/svg/invisible.svg",     name: "SWFFG.Status.Invisible" },
      { id: "poisoned",     img: "icons/svg/poison.svg",        name: "SWFFG.Status.Poisoned" },
      { id: "sleeping",     img: "icons/svg/sleep.svg",         name: "SWFFG.Status.Sleeping" },
      { id: "unconscious",  img: "icons/svg/unconscious.svg",   name: "SWFFG.Status.Unconscious" },
      { id: "frozen",       img: "icons/svg/frozen.svg",        name: "SWFFG.Status.Frozen" },
      { id: "blessed",      img: "icons/svg/angel.svg",         name: "SWFFG.Status.Blessed" },
      { id: "stunned",      img: "icons/svg/daze.svg",          name: "SWFFG.Status.Stunned" },
      { id: "regenerating", img: "icons/svg/regen.svg",         name: "SWFFG.Status.Regenerating" },
      { id: "degenerating", img: "icons/svg/degen.svg",         name: "SWFFG.Status.Degenerating" },
      { id: "fireShield",   img: "icons/svg/fire-shield.svg",   name: "SWFFG.Status.FireShield" },
      { id: "iceShield",    img: "icons/svg/ice-shield.svg",    name: "SWFFG.Status.IceShield" },
      { id: "magicShield",  img: "icons/svg/mage-shield.svg",   name: "SWFFG.Status.MagicShield" },
      { id: "silenced",     img: "icons/svg/silenced.svg",      name: "SWFFG.Status.Silenced" },
      { id: "shocked",      img: "icons/svg/lightning.svg",     name: "SWFFG.Status.Shocked" },
      { id: "corroding",    img: "icons/svg/acid.svg",          name: "SWFFG.Status.Corroding" },
      { id: "deaf",         img: "icons/svg/deaf.svg",          name: "SWFFG.Status.Deaf" },
      { id: "paralyzed",    img: "icons/svg/paralysis.svg",     name: "SWFFG.Status.Paralyzed" },
      { id: "empowered",    img: "icons/svg/upgrade.svg",       name: "SWFFG.Status.Empowered" },
      { id: "weakened",     img: "icons/svg/downgrade.svg",     name: "SWFFG.Status.Weakened" },
    ];
    for (const condition of genericConditions) {
      CONFIG.statusEffects.push({ ...condition, changes: [], order: GENERIC_STATUS_ORDER });
    }

    // Wire the only two conditions that have real effects: Blinded removes the token's vision,
    // Invisible hides the token from others. Everything else is a cosmetic marker.
    CONFIG.specialStatusEffects.BLIND = "blinded";
    CONFIG.specialStatusEffects.INVISIBLE = "invisible";
    // DEFEATED must be repointed too. Foundry defaults it to the core "dead" status, but we emptied
    // CONFIG.statusEffects above, so that id no longer exists in this system. Core's combat tracker
    // toggle calls actor.toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED), which THROWS on an
    // unregistered id - so marking a combatant defeated blew up mid-handler, and anything
    // reading Combatant#isDefeated (our own initiative-slot accounting below, plus modules such as
    // Monk's Bloodsplats) could never see a defeated unit. Point it at the status we actually ship.
    CONFIG.specialStatusEffects.DEFEATED = "starwarsffg-defeated";

    // custom statuses defined by the user
    try {
      const addedStatuses = $.parseJSON(game.settings.get("starwarsffg", "additionalStatuses"));
      for (const status of addedStatuses) {
        // A second status under an id already taken makes toggling either of them unreliable.
        if (status?.id && CONFIG.statusEffects.some((existing) => existing.id === status.id)) {
          CONFIG.logger.warn(`Skipping the custom status "${status.name ?? status.id}": the id "${status.id}" is already in use`);
          continue;
        }
        // Spread last so a custom status may set its own `order` and place itself.
        CONFIG.statusEffects.push({ order: CUSTOM_STATUS_ORDER, ...status });
      }

    } catch (e) {
      // ui.notifications does not exist yet during init. Calling it here threw out of this catch and
      // aborted the rest of init - sheet registration included - so a typo in this one setting took
      // the whole system down. Skip the custom statuses, log now, and warn once the world is up.
      CONFIG.logger.warn("Failed to load custom statuses, likely bad JSON", e);
      Hooks.once("ready", () => ui.notifications.warn(game.i18n.localize("SWFFG.Settings.AdditionalStatuses.BadJson")));
    }

  // Register sheet application classes
  // Core's V1 sheets, gone with the V1 applications in V16
  const coreSheets = foundry.appv1?.sheets;
  if (coreSheets?.ActorSheet) foundry.documents.collections.Actors.unregisterSheet("core", coreSheets.ActorSheet);
  // V2-full migration: the V1/V2 actor + adversary sheets now resolve to the
  // same native ApplicationV2 sheet. ActorSheetFFG / AdversarySheetFFG are the
  // real classes (ActorSheetFFG takes makeDefault); the V2 names stay registered
  // without makeDefault only as deprecated aliases so worlds with
  // `flags.core.sheetClass === "ffg.ActorSheetFFGV2"` / `"ffg.AdversarySheetFFGV2"`
  // keep resolving.
  foundry.documents.collections.Actors.registerSheet("ffg", ActorSheetFFG, { makeDefault: true, label: "Actor Sheet" });
  foundry.documents.collections.Actors.registerSheet("ffg", ActorSheetFFGV2, { label: "Actor Sheet v2 (deprecated, use Actor Sheet)" });
  foundry.documents.collections.Actors.registerSheet("ffg", AdversarySheetFFG, { types: ["character"], label: "Adversary Sheet" });
  foundry.documents.collections.Actors.registerSheet("ffg", AdversarySheetFFGV2, { types: ["character"], label: "Adversary Sheet v2 (deprecated, use Adversary Sheet)" });
  if (coreSheets?.ItemSheet) foundry.documents.collections.Items.unregisterSheet("core", coreSheets.ItemSheet);
  // V2-full migration: ItemSheetFFG and ItemSheetFFGV2 now resolve to the same
  // native ApplicationV2 sheet. ItemSheetFFG is the real, default class;
  // ItemSheetFFGV2 stays registered (no makeDefault) only as a deprecated alias
  // so worlds with `flags.core.sheetClass === "ffg.ItemSheetFFGV2"` keep resolving.
  foundry.documents.collections.Items.registerSheet("ffg", ItemSheetFFG, { makeDefault: true, label: "Item Sheet" });
  foundry.documents.collections.Items.registerSheet("ffg", ItemSheetFFGV2, { label: "Item Sheet v2 (deprecated, use Item Sheet)" });

  // Add utilities to the global scope, this can be useful for macro makers
  window.DicePoolFFG = DicePoolFFG;

  // add back in the select helper (under a new name, so we don't get warnings)
  Handlebars.registerHelper({
    selectFfg: function (selected, options) {
      const escapedValue = RegExp.escape(Handlebars.escapeExpression(selected));
      const rgx = new RegExp(' value=[\"\']' + escapedValue + '[\"\']');
      const html = options.fn(this);
      return html.replace(rgx, "$& selected");
    }
  });

  // Register Handlebars utilities
  Handlebars.registerHelper("json", JSON.stringify);

  // Allows {if X = Y} type syntax in html using handlebars
  Handlebars.registerHelper("iff", function (a, operator, b, opts) {
    var bool = false;
    switch (operator) {
      case "==":
        bool = a == b;
        break;
      case ">":
        bool = a > b;
        break;
      case "<":
        bool = a < b;
        break;
      case "!=":
        bool = a != b;
        break;
      case "contains":
        if (a && b) {
          bool = a.includes(b);
        } else {
          bool = false;
        }
        break;
      default:
        throw "Unknown operator " + operator;
    }

    if (bool) {
      return opts.fn(this);
    } else {
      return opts.inverse(this);
    }
  });

  Handlebars.registerHelper("renderMultiple", function (count, obj) {
    let items = [];
    for (let i = 0; i < count; i += 1) {
      items.push(obj);
    }

    return new Handlebars.SafeString(items.join(""));
  });

  Handlebars.registerHelper("calculateSpecializationTalentCost", function (idString) {
    const id = parseInt(idString.replace("talent", ""), 10);

    const cost = (Math.trunc(id / 4) + 1) * 5;

    return cost;
  });

  Handlebars.registerHelper("calculateSignatureAbilityCost", function (idString) {
    const id = parseInt(idString.replace("upgrade", ""), 10);

    const cost = (Math.trunc(id / 4) + 2) * 5;

    return cost;
  });

  // a weapon stat as the attack uses it (helpers/shown-stat.js)
  Handlebars.registerHelper("shownStat", (stat) => shownStat(stat));
  // the stat cells of a weapon's row on an actor sheet, with its ammo (integrations/special-ammo.js)
  Handlebars.registerHelper("weaponRowStats", (item) => SpecialAmmo.rowStats(item));

  Handlebars.registerHelper("math", function (lvalue, operator, rvalue, options) {
    lvalue = parseFloat(lvalue);
    rvalue = parseFloat(rvalue);

    return {
      "+": lvalue + rvalue,
      "-": lvalue - rvalue,
      "*": lvalue * rvalue,
      "/": lvalue / rvalue,
      "%": lvalue % rvalue,
    }[operator];
  });

  Handlebars.registerHelper("contains", function (obj1, property, value, opts) {
    let bool = false;
    if (Array.isArray(obj1) || obj1 instanceof Collection) {
      bool = obj1.some((e) => e[property] === value);
    } else if (typeof obj1 === "object") {
      bool = Object.keys(obj1).some(function (k) {
        return obj1[k][property] === value;
      });
    } else if (typeof obj1 === "string") {
      return obj1.includes(property);
    }

    if (bool) {
      return opts.fn(this);
    } else {
      return opts.inverse(this);
    }
  });

  Handlebars.registerHelper("keylen", function (obj) {
    try {
      return Object.keys(obj).length;
    } catch (e) {
      return 0;
    }
  });

  Handlebars.registerHelper("in", function (value, array) {
    if (!Array.isArray(array)) {
      return false;
    }
    return array.indexOf(value) >= 0;
  });

  Handlebars.registerHelper("ffgDiceSymbols", function (text) {
    return PopoutEditor.renderDiceImagesSync(text, {});
  });

  Handlebars.registerHelper("object", function ({ hash }) {
    return hash;
  });
  Handlebars.registerHelper("array", function () {
    return Array.from(arguments).slice(0, arguments.length - 1);
  });

  Handlebars.registerHelper("defaultImage", function(img) {
    return ["icons/svg/mystery-man.svg", "icons/svg/item-bag.svg"].includes(img);
  });

  Handlebars.registerHelper('each_when', function(list, propName, value, options) {
    let result = '';
    for(let i = 0; i < list.length; ++i)
        if(list[i][propName] == value)
            result += options.fn({item: list[i]});

    return result.length > 0 ? result : options.inverse();
  });


  await TemplateHelpers.preload();
});

Hooks.on("renderChatInput", (app, html, data) => {
  if (app.id === "chat") {
    // add in the chat dice roller
    const rollButtonId = "ffgChatRoll";
    if (!document.querySelector(`#${rollButtonId}`)) {

      const rollButton = document.createElement("button");
      rollButton.id = rollButtonId;
      rollButton.type = "button";
      rollButton.classList.add("ui-control", "icon", "fa-light", "fa-dice-d20");

      // Fall back gracefully, so that a change to core's chat controls cannot throw here and drop
      // the button.
      const root = html instanceof HTMLElement ? html : (html?.[0] ?? document);
      const anchor =
        root.querySelector(".control-buttons") ||
        root.querySelector(".chat-controls") ||
        root;
      anchor.appendChild(rollButton);

      rollButton.onclick = async function () {
        const dicePool = new DicePoolFFG();
        let user = {
          data: game.user.system,
        };
        await DiceHelpers.displayRollDialog(user, dicePool, game.i18n.localize("SWFFG.RollingDefaultTitle"), "");
      }
    }
  }
});

// The Items-directory Critical Roller launcher was retired: critical rolls
// from attacks now open the roller in apply mode via the weapon chat card's
// Apply Crit button (helpers/apply-crit.js). The standalone roller remains
// reachable from the Destiny Tracker menu and game.ffg.CriticalRollerFFG.

Hooks.on("renderCompendiumDirectory", (app, html, data) => {
  if (game.user.isGM) {
    let div;
    div = document.createElement("div");
    div.className = "og-character-import";
    div.innerHTML = `<hr><h4>${game.i18n.localize("SWFFG.Importer.Heading")}</h4>
    <button class="og-character" style="width:100%;margin-bottom:4px;">${game.i18n.localize("SWFFG.Importer.Data.Button")}</button>
    <button class="swa-character" style="width:100%;">${game.i18n.localize("SWFFG.Importer.Adversaries.Title")}</button>`;
    html.querySelector(".directory-footer")?.appendChild(div);
    // add event handlers with addEventListener()
    div.querySelector(".og-character")?.addEventListener("click", (event) => {
      event.preventDefault();
      new DataImporter().render(true);
    });
    div.querySelector(".swa-character")?.addEventListener("click", (event) => {
      event.preventDefault();
      new SWAImporter().render(true);
    });
  }
});

// Update chat messages with dice images
// (renderChatMessageHTML passes a raw HTMLElement, so wrap it for the jQuery code below.)
Hooks.on("renderChatMessageHTML", async (app, html, messageData) => {
  html = $(html);
  const content = html.find(".message-content");
  // Only re-render content that has something to render: a dice/symbol code ([SU], :boost:) or a
  // roll tag. Core has already enriched the message, so for everything else this was a second
  // enrichHTML per message (the whole log on load) - and the innerHTML write that followed it threw
  // away any listener another module had bound inside the message during this same hook.
  const original = content[0]?.innerHTML ?? "";
  if (/\[[a-z]{2}|:[a-z]+:/i.test(original)) {
    const rendered = await PopoutEditor.renderDiceImages(original);
    if (rendered !== content[0].innerHTML) content[0].innerHTML = rendered;
  }

  // Apply Damage / Apply Crit buttons on weapon-attack cards. `app` is the
  // ChatMessage document; both binders expect (message, jQuery html).
  ApplyDamage.bindChatMessage(app, html);
  ApplyCrit.bindChatMessage(app, html);
  // Apply Blast: kept once Blast has been activated on Spend Results (helpers/blast.js)
  Blast.bindChatMessage(app, html);
  // Apply Ion and the Ion result cards' buttons (helpers/ion.js)
  try {
    IonRules.bindChatMessage(app, html);
  } catch (err) {
    CONFIG.logger.warn("Failed to decorate a chat message with the Ion rules", err);
  }
  // Roll-request cards and the unspent-results strip. Bound here, after the content rewrite above,
  // because that rewrite replaces the card's markup and would take these with it. Guarded so that a
  // card these cannot decorate still gets the listeners bound below.
  try {
    RollRequestApp.bindChatMessage(app, html);
    BondInvocation.bindChatMessage(app, html);
    DestinyReroll.bindChatMessage(app, html);
    ImprovisedDetonation.bindChatMessage(app, html);
    ImprovisedWeapons.bindChatMessage(app, html);
    SpendResults.bindChatMessage(app, html);
    ForcePoints.bindChatMessage(app, html);
    bindCritAutomationCard(app, html);
    EncounterRecovery.bindCard(app, html);
    SpecialAmmo.bindChatMessage(app, html);
    Sunder.bindChatMessage(app, html);
    LastStand.bindChatMessage(app, html);
    TalentCombat.decorateCritCard(app, html);
    if (TalentAutomation.enabled) TalentAttacks.decorateCritCard(app, html);
    TalentActions.bindChatMessage(app, html);
    TalentRerolls.bindChatMessage(app, html);
    TextTalents.bindChatMessage(app, html);
    Caretaker.bindChatMessage(app, html);
    TalentReactions.bindChatMessage(app, html);
    VoiceInMyHead.bindChatMessage(app, html);
    GmDestiny.bindChatMessage(app, html);
    SignatureAbilities.bindChatMessage(app, html);
    TalentCards.bindChatMessage(app, html);
    WeaponTiming.bindChatMessage(app, html?.[0] ?? html);
    CheckOutcome.bindChatMessage(app, html);
  } catch (err) {
    CONFIG.logger.warn("Failed to decorate a chat message with the table tools", err);
  }

  // the actor, token and item are looked up again here; the sender's Attack Boosts come along
  html.on("click", ".ffg-pool-to-player", () => RollBuilderFFG.openSentPool(messageData.message.flags.starwarsffg));

  // collapse / expand item details
  html.find(".starwarsffg.item-card .summary").on("click", async (event) => {
    event.preventDefault();
    const li = $(event.currentTarget);
    const details = li.parent().children(".collapsible-content");
    const collapseButton = li.children(".collapse-toggle");
    // Toggle summary
    if (li.hasClass("expanded")) {
      details.slideUp(200, () => details.hide());
    } else {
      details.show();
      details.slideDown(200);
    }
    li.toggleClass("expanded");
    collapseButton.toggleClass("fa-chevron-down");
    collapseButton.toggleClass("fa-chevron-left");
  });

  // item card tooltips
  html.find(".starwarsffg.item-card .item-pill, .starwarsffg .specials .hover-tooltip").on("mouseover", (event) => {
    itemPillHover(event);
  });
});

// Reroll an FFG roll from the chat log context menu, either with the exact same
// dice pool ("Reroll") or with the check and the difficulty each upgraded once
// ("Escalate").
function getMessageRollFFG(li) {
  const message = game.messages.get(li?.dataset?.messageId);
  if (!message || !(game.user.isGM || message.isAuthor)) return {};
  try {
    return { message, original: message.rolls.find((r) => r instanceof RollFFG) };
  } catch (e) {
    // rolls that fail to deserialize (e.g. from an older system version) cannot be rerolled
    return {};
  }
}

async function rerollMessage(li, { escalate = false } = {}) {
  const { message, original } = getMessageRollFFG(li);
  if (!original) return;

  const reroll = buildReroll(original, { escalate });

  // Preserve the original message's visibility instead of the user's current roll mode.
  let rollMode = "publicroll";
  if (message.blind) rollMode = "blindroll";
  else if (message.whisper?.length) {
    rollMode = message.whisper.every((id) => game.users.get(id)?.isGM) ? "gmroll" : "selfroll";
  }

  const tag = game.i18n.localize(escalate ? "SWFFG.ChatEscalate" : "SWFFG.ChatReroll");
  const created = await reroll.toMessage(
    {
      user: game.user.id,
      speaker: message.speaker,
      flavor: message.flavor ? `${message.flavor} (${tag})` : tag,
      // the attack and talent details of the card it rerolls (dice/reroll.js)
      flags: { starwarsffg: rerollFlags(message) },
    },
    { rollMode }
  );
  // a check that applied its own result takes it back and applies this one
  await CheckOutcome.replay(message, created);
}

Hooks.on("getChatMessageContextOptions", (application, options) => {
  const reroll = game.i18n.localize("SWFFG.ChatReroll");
  const canReroll = (li) => !!getMessageRollFFG(li).original;
  const escalate = game.i18n.localize("SWFFG.ChatEscalate");
  // Escalating only makes sense when the roll actually contains FFG pool dice.
  const canEscalate = (li) => !!getMessageRollFFG(li).original?.hasFFG;
  options.push(
    {
      label: reroll,
      icon: '<i class="fas fa-redo"></i>',
      visible: canReroll,
      onClick: (_event, li) => rerollMessage(li),
    },
    {
      label: escalate,
      icon: '<i class="fas fa-angle-double-up"></i>',
      visible: canEscalate,
      onClick: (_event, li) => rerollMessage(li, { escalate: true }),
    }
  );
});

// Handle crew registration
Hooks.on("dropActorSheetData", (...args) => {
    register_crew(...args);
});

function isCurrentVersionNullOrBlank(currentVersion) {
  return currentVersion === "null" || currentVersion === '' || currentVersion === null;
}

// Handle migration duties
Hooks.once("ready", async () => {
  SettingsHelpers.readyLevelSetting();

  // `tools/datamodel-prune-scan.js` is a read-only diagnostic that is run by hand, from a macro or
  // the console, a handful of times in a system's life. It used to be a boot `esmodule`, so every
  // client fetched and executed it on every load. It is now fetched on first call instead; the two
  // documented entry points keep working unchanged.
  registerPruneScanEntryPoint();

  // Forward Apply Damage / Apply Crit writes from non-owning players to the GM.
  registerGMBridge();
  CheckOutcome.register();

  // Log adversary-roll diagnostics forwarded from players on the GM machine.
  RollBuilderFFG.registerRollLogBridge();

  // Stop core rendering "11m 364d ago" on chat messages when this client's
  // clock lags the server's. Self-disabling on builds that have been fixed.
  registerChatTimestampGuard();

  // NOTE: the "currentVersion" will be updated in handleUpdate, preventing the code below from running in the future
  // this is intended to encourage migrating code to this file to clean up the main file
  // a migration that fails must not take the rest of the start-up with it; it is tried again at the next start
  try {
    await handleUpdate();
  } catch (err) {
    console.error("Star Wars FFG | Updating the world to this version failed", err);
    ui.notifications.error(game.i18n.localize("SWFFG.Migrate.Failed"), { permanent: true });
  }

  // This build ships under its own system id so it can be installed beside the
  // stable system, which means a world duplicated from that system keeps all of
  // its flags and settings under the old id. Offer to copy them across once.
  try {
    await promptLegacyScopeMigration();
  } catch (err) {
    CONFIG.logger?.warn?.("Legacy-scope migration prompt failed", err);
  }

  const currentVersion = game.settings.get("starwarsffg", "systemMigrationVersion");

  const isAlpha = game.system.version.includes("alpha");

  if (isAlpha && game.user.isGM) {
    let d = new DialogV2({
        window: { title: "Warning" },
        content: "<p>This is an alpha release of the system.  It is not recommended for regular gameplay. <b>There will be bugs.</b> <br><br>Check Discord or the GitHub repo for the latest stable version.</p>",
        buttons: [
          {
            action: "one",
            icon: "fas fa-check",
            label: "I understand",
            default: true,
            // leaving in case I get feedback to update a game setting to not show this on every load
            callback: (event, button, dialog) => { return console.log("Chose One"); },
          },
        ],
        rejectClose: false,
      });
    d.render(true);
  }

  if ((isAlpha || isCurrentVersionNullOrBlank(currentVersion) || parseFloat(currentVersion) < parseFloat(game.system.version)) && game.user.isGM) {
    CONFIG.logger.log(`Migrating to from ${currentVersion} to ${game.system.version}`);

    // Calculating wound and strain .value from .real_value is no longer necessary due to the Token._drawBar() override in swffg-main.js
    // This is a temporary migration check to transfer existing actors .real_value back into the correct .value location.
    game.actors.forEach((actor) => {
      if (actor.type === "character" || actor.type === "minion") {
        if (actor.system.stats.wounds.real_value != null) {
          actor.system.stats.wounds.value = actor.system.stats.wounds.real_value;
          game.actors.get(actor.id).update({ ["system.stats.wounds.real_value"]: null });
          CONFIG.logger.log("Migrated stats.wounds.value from stats.wounds.real_value");
          CONFIG.logger.log(actor.system.stats.wounds);
        }
        if (actor.system.stats.strain.real_value != null) {
          actor.system.stats.strain.value = actor.system.stats.strain.real_value;
          game.actors.get(actor.id).update({ ["system.stats.strain.real_value"]: null });
          CONFIG.logger.log("Migrated stats.strain.value from stats.strain.real_value");
          CONFIG.logger.log(actor.system.stats.strain);
        }

        // migrate all character to using current skill list if not default.
        let skilllist = game.settings.get("starwarsffg", "skilltheme");

        if (CONFIG.FFG?.alternateskilllists?.length) {
          try {
            let skills = JSON.parse(JSON.stringify(CONFIG.FFG.alternateskilllists.find((list) => list.id === skilllist)));
            CONFIG.logger.log(`Applying skill theme ${skilllist} to actor ${actor.name}`);

            Object.keys(actor.system.skills).forEach((skill) => {
              if (!skills.skills[skill] && !actor.system.skills?.[skill]?.nontheme) {
                skills.skills[`-=${skill}`] = null;
              } else {
                skills.skills[skill] = {
                  ...skills.skills[skill],
                  ...actor.system.skills[skill],
                };
              }
            });

            actor.update({
              data: {
                skills: skills.skills,
              },
            });
          } catch (err) {
            CONFIG.logger.warn(err);
          }
        }
      }
    });

    if (isAlpha || isCurrentVersionNullOrBlank(currentVersion) || parseFloat(currentVersion) < 1.1) {
      // Migrate alternate skill lists from file if found
      try {
        let skillList = [];

        let data = await foundry.applications.apps.FilePicker.browse("data", `worlds/${game.world.id}`, { bucket: null, extensions: [".json", ".JSON"], wildcard: false });
        if (data.files.includes(`worlds/${game.world.id}/skills.json`)) {
          // if the skills.json file is found AND the skillsList in setting is the default skill list then read the data from the file.
          // This will make sure that the data from the JSON file overwrites the data in the setting.
          if ((await game.settings.get("starwarsffg", "arraySkillList")) === defaultSkillList) {
            const fileData = await fetch(`/worlds/${game.world.id}/skills.json`).then((response) => response.json());
            await game.settings.set("starwarsffg", "arraySkillList", JSON.stringify(fileData));
            skillList = fileData;
          }
        } else {
          skillList = await parseSkillList();
        }

        CONFIG.FFG.alternateskilllists = skillList;
        if (game.settings.get("starwarsffg", "skilltheme") !== "starwars") {
          const altSkills = JSON.parse(JSON.stringify(CONFIG.FFG.alternateskilllists.find((list) => list.id === game.settings.get("starwarsffg", "skilltheme")).skills));

          let skills = {};
          Object.keys(altSkills).forEach((skillKey) => {
            if (altSkills?.[skillKey]?.value) {
              skills[skillKey] = { ...altSkills[skillKey] };
            } else {
              skills[skillKey] = { value: skillKey, ...altSkills[skillKey] };
            }
          });

          const sorted = Object.keys(skills).sort(function (a, b) {
            const x = game.i18n.localize(skills[a].abrev);
            const y = game.i18n.localize(skills[b].abrev);

            return x < y ? -1 : x > y ? 1 : 0;
          });

          let ordered = {};
          sorted.forEach((skill) => {
            ordered[skill] = skills[skill];
          });

          CONFIG.FFG.skills = ordered;
        }
      } catch (err) {
        CONFIG.logger.error(err);
      }
    }
    // migrate embedded items
    if (isAlpha || isCurrentVersionNullOrBlank(currentVersion) || parseFloat(currentVersion) < 1.8) {
      ui.notifications.info(`Migrating Star Wars FFG System Deep Embedded Items`);
      CONFIG.logger.debug('Migrating Star Wars FFG System Deep Embedded Items');

      // items owned by actors
      game.actors.forEach((actor) => {
        let update_data = [];
        actor.items.forEach((item) => {
          let updated_item = item.toObject(true);
          if (["weapon", "armour", "shipweapon"].includes(item.type)) {
            // iterate over attachments and modifiers on the item
            updated_item.system.itemmodifier.map((modifier) => {
              if (modifier !== null && modifier?.hasOwnProperty('data')) {
                modifier.system = modifier.data;
                delete modifier.data;
              }
            });

            updated_item.system.itemattachment.map((attachment) => {
              if (attachment !== null && attachment.hasOwnProperty('data')) {
                attachment.system = attachment.data;
                delete attachment.data;
              }
            });
            // push the updated items to the list of items to update
            update_data.push(updated_item);
          }
        });
        if (!foundry.utils.isEmpty(update_data)) {
          // persist the changes for items owned by this actor to the DB
          actor.update({items: update_data});
        }
      });
      // move on to items in the world
      game.items.forEach((item) => {
        let updated = false;
        let updated_item = item.toObject(true);
        if (["weapon", "armour", "shipweapon"].includes(item.type)) {
          // iterate over attachments and modifiers on the item
          updated_item.system.itemmodifier.map((modifier) => {
            if (modifier?.hasOwnProperty('data')) {
              updated = true;
              modifier.system = modifier.data;
              delete modifier.data;
            }
          });

          updated_item.system.itemattachment.map((attachment) => {
            if (attachment.hasOwnProperty('data')) {
              updated = true;
              attachment.system = attachment.data;
              delete attachment.data;
            }
          });
        }
        if (updated && !foundry.utils.isEmpty(updated_item)) {
          // persist the changes to the DB
          item.update(updated_item);
        }
      });
      CONFIG.logger.debug('Migration of Star Wars FFG System Deep Embedded Items completed!');
      ui.notifications.info(`Migration of Star Wars FFG System Deep Embedded Items completed!`);
    }

    // migrate compendiums and flags
    if (isAlpha || isCurrentVersionNullOrBlank(currentVersion) || parseFloat(currentVersion) < 1.61) {
      ui.notifications.info(`Migrating Starwars FFG System for version ${game.system.version}. Please be patient and do not close your game or shut down your server.`, { permanent: true });

      try {

        // Update old pack to latest data model
          // TODO: uncomment
        //for (let pack of game.packs) {
        //  await pack.migrate();
        //}

        // Copy old flags to new system scope
        FlagMigrationHelpers.migrateFlags()

        ui.notifications.info(`Starwars FFG System Migration to version ${game.system.version} completed!`, { permanent: true });
      } catch (err) {
        CONFIG.logger.error(`Error during system migration`, err);
      }
    }
    if (isAlpha || isCurrentVersionNullOrBlank(currentVersion) || parseFloat(currentVersion) < 1.805) {
      // update skill sets
      ui.notifications.info('Updating skill groupings, please be patient...');
      try {
        const skillTheme = game.settings.get("starwarsffg", "skilltheme");
        if (skillTheme === 'starwars') {
          const skills = CONFIG.FFG.alternateskilllists.find((list) => list.id === skillTheme).skills;
          const actors = game.actors.filter(i => i.type === 'character' || i.type === 'minion');
          for (const actor of actors) {
            for (const skillName of Object.keys(actor.system.skills)) {
              let skillData = actor.system.skills[skillName];
              if (skillData.type !== skills[skillName].type) {
                skillData.type = skills[skillName].type;
                await actor.update({[`system.skills.${skillName}.type`]: skillData.type});
              }
            }
          }
        }
      } catch (error) {
        CONFIG.logger.warn(error);
      }
      ui.notifications.info('Done updating skill groupings!');
    }
  }

  // Wait to register hotbar drop hook on ready so that modules could register earlier if they want to
  Hooks.on("hotbarDrop", (bar, data, slot) => {
    // answered synchronously (see handlesHotbarDrop); the macro itself is built without awaiting
    if (!handlesHotbarDrop(data)) return true;
    createFFGMacro(bar, data, slot);
    return false;
  });
  Hooks.on("createMacro", (macro, _options, userId) => {
    if (userId === game.user.id) updateMacro(macro).catch((err) => CONFIG.logger.warn("Unable to set the macro's picture", err));
  });

  CareerPowers.registerHooks();

  Hooks.on("createItem", async (item, options, userId) => {
    if (userId != game.user.id) return
    // add talents from species to character
    if (item.isEmbedded && item.parent.documentName === "Actor") {
      const actor = item.actor
      if (item.type === "species" && actor.type === "character") {
        const toAdd = [];
        // talents
        for(const talentId of Object.keys(item.system.talents)) {
          const talentUuid = item.system.talents[talentId].source;
          const talent = await fromUuid(talentUuid);
          if (talent) {
            toAdd.push(talent);
          }
        }
        // abilities
        for(const abilityId of Object.keys(item.system.abilities)) {
          const abilityData = item.system.abilities[abilityId];
          const abilityItem = await new Item(
            {
              name: abilityData.name,
              type: "ability",
              system: {
                description: abilityData.system?.description ?? "",
              },
              // which species granted it, so removing the species removes it (a flag: the ability
              // model has no system.fromSpecies, and a value there was pruned on create)
              flags: { starwarsffg: { fromSpecies: item.id } },
            },
            {
              temporary: true,
            },
          );
          toAdd.push(abilityItem);
        }
        if (toAdd.length > 0) {
          const created = await actor.createEmbeddedDocuments("Item", toAdd);
          created.forEach(created_item => {
            // mark the talents as coming from a species (abilities already name it)
            if (created_item.type !== "ability") created_item.update({flags: {starwarsffg: {fromSpecies: true}}});
          });
        }
      }
      // the free rank or talent a species leaves to its player, and its claws (helpers/species-choices.js)
      if (["species", "career"].includes(item.type)) {
        try {
          await SpeciesChoices.onCreate(item);
        } catch (e) {
          CONFIG.logger.warn("Species choices could not be asked for", e);
        }
      }
      // FFG rule: acquiring a new specialization may give free access to unranked talents already
      // owned in another tree (e.g. a shared talent sitting in the new tree's top tier). Resolve
      // those now so the character doesn't have to buy them again.
      if (item.type === "specialization" && actor.type === "character") {
        try {
          await ActorHelpers.autoPurchaseConnectedTalents(actor);
        } catch (e) {
          CONFIG.logger.warn("Failed to auto-purchase connected cross-tree talents on specialization add", e);
        }
      }
    }
  });
  // FFG rule: an unranked talent already owned in another tree is gained for free once it is
  // reached in a new tree. The purchase button resolves this itself, but a talent can also become
  // learned by ticking its checkbox on the specialization sheet, by an import, or by any other
  // direct write - and in those cases nothing re-checked the *other* trees, so a talent that was
  // already connected in tree A stayed unlearned until an adjacent node in tree A was bought.
  // Watching updates covers every one of those paths.
  Hooks.on("updateItem", async (item, changed, options, userId) => {
    if (userId != game.user.id) return;
    if (item.type !== "specialization") return;
    if (!item.isEmbedded || item.parent?.documentName !== "Actor") return;
    const actor = item.actor;
    if (actor?.type !== "character") return;
    // Only react when a node actually became learned. Refunds also rewrite the talent grid, and
    // cascading over one would immediately re-grant the node that was just given up. (The cascade
    // writes back to specialization items and so re-enters this hook; it guards its own
    // re-entrancy.)
    const changedTalents = changed?.system?.talents ?? changed?.data?.talents;
    if (!changedTalents) return;
    const anyLearned = Object.values(changedTalents).some((t) => TalentTree._bool(t?.islearned));
    if (!anyLearned) return;
    try {
      await ActorHelpers.autoPurchaseConnectedTalents(actor);
    } catch (e) {
      CONFIG.logger.warn("Failed to auto-purchase connected cross-tree talents on tree update", e);
    }
  });

  // data for _onDropItemCreate has system.encumbrance.adjusted = 0, despite it being proper in the item itself
  Hooks.on("deleteItem", async (item, options, userId) => {
    if (userId != game.user.id) return
    // remove talents, abilities added by species
    if (item.isEmbedded && item.parent.documentName === "Actor") {
      const actor = item.actor
      if (item.type === "species" && actor.type === "character") {
        const grantedXp = parseInt(item.system.startingXP, 10) || 0;
        // Write against the BASE values: `system.experience.available` is the effective value
        // (base minus the "purchased-*" effects), and storing it back as the base counted every
        // purchase a second time - swapping species dropped available XP by the whole spend.
        const base = ActorHelpers.baseExperience(actor);
        const currentAvailable = actor.system.experience.available;
        const currentTotal = actor.system.experience.total;
        await actor.update({"system.experience": {
          available: base.available - grantedXp,
          total: base.total - grantedXp,
        }});
        await xpLogUndo(
          actor,
          grantedXp,
          currentAvailable - grantedXp,
          currentTotal - grantedXp,
        );
        const toDelete = [];
        for(const talentId of Object.keys(item.system.talents)) {
          const speciesTalent = item.system.talents[talentId];
          const actorTalent = actor.items.find(i => i.name === speciesTalent.name && i.type === "talent");
          if (actorTalent) {
            toDelete.push(actorTalent.id);
          }
        }
        // build the abilities list
        // Abilities granted before 5.0.19 carry only fromSpecies: true; match those by name.
        const abilityNames = new Set(Object.values(item.system.abilities ?? {}).map((a) => a?.name));
        for (const ability of actor.items.filter((i) => i.type === "ability" && (i.flags?.starwarsffg?.fromSpecies === item.id
          || (i.flags?.starwarsffg?.fromSpecies === true && abilityNames.has(i.name))))) {
          toDelete.push(ability.id);
        }
        toDelete.push(...actor.items.filter((i) => SpeciesChoices.isWeaponOf(i, item)).map((i) => i.id));
        if (toDelete.length > 0) {
          await actor.deleteEmbeddedDocuments("Item", toDelete);
        }
        // whoever replaces the species waits for this (apps/character-creator.js): the XP log and the granted talents,
        // found by name, are only safe to write once the old ones are gone
        Hooks.callAll("ffgSpeciesRemoved", actor, item);
      }
    }
  });

  // Display Destiny Pool

  // What a new session resets or rolls: the per-session Destiny Point spends and talents (one
  // session id, helpers/destiny-session.js), Flyn's Echo, and the dice passed on out of combat that
  // nobody rolled (helpers/passed-dice.js).
  const sessionLimits = BondInvocation.enabled || DestinyReroll.enabled || TalentUses.enabled;
  const sessionTools = sessionLimits || FlynsEcho.enabled || SpendResults.enabled;
  const startSession = async () => {
    if (sessionLimits) await DestinySession.reset();
    await PassedDice.clear();
    if (FlynsEcho.enabled) await FlynsEcho.rollSession();
    ui.notifications.info(game.i18n.localize("SWFFG.DestinySession.NewSessionDone"));
  };
  // Ending an encounter that is not a combat: encounter talents, Flyn's Echo, strain recovery.
  const encounterTools = EncounterRecovery.endable;

  // future functionality to allow multiple menu items to be passed to destiny pool
  const defaultDestinyMenu = [
    {
      name: game.i18n.localize("SWFFG.GroupManager"),
      icon: '<i class="fas fa-users"></i>',
      callback: () => {
        new GroupManager().render(true);
      },
      minimumRole: CONST.USER_ROLES.GAMEMASTER,
      // drawn to the left of the points; every other entry goes in the row under them
      beside: true,
    },
    ...(PlayingTonight.installed
      ? [
          {
            name: game.i18n.localize("SWFFG.PlayingTonight.Title"),
            icon: '<i class="fa-solid fa-users-viewfinder"></i>',
            callback: () => PlayingTonight.open(),
            minimumRole: CONST.USER_ROLES.GAMEMASTER,
            beside: true,
          },
        ]
      : []),
    {
      name: game.i18n.localize("SWFFG.CriticalRoller.MenuEntry"),
      icon: '<i class="fa-solid fa-user-injured"></i>',
      callback: () => {
        CriticalRollerFFG.launch();
      },
      // Players too: a critical injury / hit sometimes has to be rolled independently of an
      // attack, and standalone mode only rolls and posts a chat card - it never writes to an
      // actor (that is the Apply Crit flow, which still routes through gm-bridge).
      minimumRole: CONST.USER_ROLES.PLAYER,
    },
  ];
  if (GmDestiny.enabled) {
    defaultDestinyMenu.push({
      name: game.i18n.localize("SWFFG.GmDestiny.Title"),
      icon: '<i class="fa-solid fa-dharmachakra"></i>',
      callback: () => GmDestiny.open(),
      minimumRole: CONST.USER_ROLES.GAMEMASTER,
    });
  }
  if (sessionTools) {
    defaultDestinyMenu.push({
      name: game.i18n.localize("SWFFG.DestinySession.NewSession"),
      icon: '<i class="fa-solid fa-rotate-left"></i>',
      callback: () => startSession().catch((err) => CONFIG.logger.warn("Failed to start a new session", err)),
      minimumRole: CONST.USER_ROLES.GAMEMASTER,
    });
  }
  if (encounterTools) {
    // A combat ending does this by itself (helpers/encounter-recovery.js).
    defaultDestinyMenu.push({
      name: game.i18n.localize("SWFFG.EncounterRecovery.End.MenuEntry"),
      icon: '<i class="fa-solid fa-flag-checkered"></i>',
      callback: () => EncounterRecovery.endEncounter({ confirm: true }).catch((err) => CONFIG.logger.warn("Failed to end the encounter", err)),
      minimumRole: CONST.USER_ROLES.GAMEMASTER,
    });
  }
  const dTracker = new DestinyTracker(undefined, { menu: defaultDestinyMenu });

  dTracker.render(true);

  await registerCrewRoles();
  registerTokenControls();
  CriticalRollerFFG.registerChatListeners();
  // Item stack splitting + character-to-character trading (socket-relayed transfers).
  StackHelpers.registerSocket();
  SendCurrency.register();
  // Table tools: status lifetimes, spend requests, the pilot panel's live refresh, the carousel.
  registerStatusExpiry();
  registerCritAutomation();
  SpendResults.register();
  ConditionalEffects.register();
  BondInvocation.register();
  DestinyReroll.register();
  TalentRerolls.register();
  Caretaker.register();
  ImprovisedDetonation.register();
  ImprovisedWeapons.register();
  CharacterPilot.register();
  RelationshipWeb.register();
  registerCombatCarousel();
  registerChatFollow();
  FlynsEcho.register();
  EncounterRecovery.register({ onRecover: (actor) => StrainRecovery.open(actor) });
  RangeBands.register();
  ForcePoints.register();
  FearCheck.register();
  StrainRecovery.register();
  Medicine.register();
  LongRecovery.register();
  CrewActions.register();
  VehiclePilot.register();
  IonRules.register();
  Hazards.register();
  TalentUses.register();
  ItemRules.register();
  ItemDamage.register();
  Sunder.register();
  LastStand.register();
  SharedMemories.register();
  Ingenuity.register();
  TalentAutomation.register();
  TalentCombat.register();
  TalentOptions.register();
  TalentAttacks.register(TalentAutomation.enabled);
  TalentActions.register();
  TalentReactions.register();
  TalentMystic.register();
  TalentSpy.register();
  TalentSwashbuckler.register();
  TalentMisc.register();
  TalentVeterans.register();
  TalentSeeker.register();
  TalentUpgrades.register();
  GearRules.register();
  Traits.register();
  Substances.register();
  TextTalents.register();
  WeaponTiming.register();
  AttachmentFit.register();
  CompetitiveCheck.register();
  PcAbilities.register();
  ForceEffects.register();
  ForceTalents.register();
  SignatureAbilities.register();
  DefensePrompt.register();
  BlockPrompt.register();
  HitTalents.register();
  TalentCards.register();
  CharacteristicAbilities.register();
  PcForms.register();
  ForceDuel.register();
  GmDestiny.register();
  SpecialAmmo.register();
  BuiltInWeapons.register();

  if (game.settings.get("starwarsffg", "useGenericSlots")) {

    game.socket.on("system.starwarsffg", async (...args) => {
      const event_type = args[0].event;
      if (event_type === "combat") {
        if (game.user.id === game.users.activeGM?.id) {
          CONFIG.logger.debug("Processing combat event from player");
          const data = args[0]?.data;
          CONFIG.logger.debug(`Received data: ${data.combatId}, ${data.round}, ${data.slot}, ${data.combatantId}`);
          const combat = game.combats.get(data.combatId);
          // two players may press the same slot: the first to arrive has it
          if (!combat || combat.getSlotClaims(data.round, data.slot) !== undefined) return;
          await combat.claimSlot(data.round, data.slot, data.combatantId);
        }
      } else if (event_type === "trackerRender") {
        CONFIG.logger.debug("Received combat tracker rerender request");
        const incomingCombatID = args[0].combatId;
        const incomingCombat = game.combats.get(incomingCombatID);
        if (!incomingCombat) return;
        incomingCombat.debounceRender();
        incomingCombat.setupTurns();
      }
    });


  }

  Hooks.on("updateActor", (actor, changed, options, userId) => {
    /*
    Vital stats (wounds / strain / hull trauma / system strain) are saved with `render: false` to
    keep the sheet responsive - the editing client repaints just the damage track instead of paying
    for a full re-render. But `render` is part of the update options, so it is broadcast: it
    suppresses the re-render for every client, and only the one that made the edit repaints. A
    second client with the same sheet open was left showing the old number, and since actor sheets
    submit on close, closing it wrote that stale value back over the change (the token bar visibly
    snapping back to it). Re-sync those inputs here instead, for remote updates only - the local
    client has already painted its own.
    */
    if (options?.render !== false || userId === game.user.id) return;
    for (const app of Object.values(actor.apps ?? {})) app.syncVitalInputs?.();
  });

  Hooks.on("refreshToken", (token) => {
    /*
    Used to render minion count (minion groups and vehicle minion groups; drawMinionCount clears the
    counter off a vehicle that is no longer a group)
    */
    if (["minion", "vehicle"].includes(token?.actor?.type)) {
      drawMinionCount(token);
    }
    if (["character", "nemesis", "rival"].includes(token?.actor?.type)) {
      drawAdversaryCount(token);
    }
    return token;
  });
  // Status Icon Counters support is handled in ActiveEffectFFG#apply, which scales additive changes
  // by the effect's stack count (flags.statuscounter.value) live during data preparation. That keeps
  // the base "+1" changes intact and re-derives the count on every prep, so no flag-watching hook is
  // needed here - core re-prepares and re-renders the actor whenever the counter flag changes.

  const turnMarkerConfigured = game.settings.get("starwarsffg", "configuredTurnMarker");
  const combatTrackerConfig = game.settings.get("core", "combatTrackerConfig");
  // Both settings are world-scoped: a player loading a world the GM has not opened since this was
  // added would otherwise throw here, at the very end of the ready hook.
  if (game.user.isGM && combatTrackerConfig.turnMarker.enabled && !turnMarkerConfigured) {
    await game.settings.set("starwarsffg", "configuredTurnMarker", true);
    combatTrackerConfig.turnMarker.enabled = false;
    await game.settings.set("core", "combatTrackerConfig", combatTrackerConfig);
  }
});

Hooks.once("diceSoNiceReady", (dice3d) => {
  let dicetheme = game.settings.get("starwarsffg", "dicetheme");
  if (!dicetheme || dicetheme == "starwars") {
    dice3d.addSystem({ id: "swffg", name: "Star Wars FFG" }, true);

    //swffg dice
    dice3d.addDicePreset(
      {
        type: "da",
        labels: ["", "s", "s", "s\ns", "a", "a", "s\na", "a\na"],
        font: "SWRPG-Symbol-Regular",
        colorset: "green",
        system: "swffg",
      },
      "d8"
    );

    dice3d.addDicePreset(
      {
        type: "di",
        labels: ["", "f", "f\nf", "t", "t", "t", "t\nt", "f\nt"],
        font: "SWRPG-Symbol-Regular",
        colorset: "purple",
        system: "swffg",
      },
      "d8"
    );

    dice3d.addDicePreset(
      {
        type: "dp",
        labels: ["", "s", "s", "s\ns", "s\ns", "a", "s\na", "s\na", "s\na", "a\na", "a\na", "x"],
        font: "SWRPG-Symbol-Regular",
        colorset: "yellow",
        system: "swffg",
      },
      "d12"
    );

    dice3d.addDicePreset(
      {
        type: "dc",
        labels: ["", "f", "f", "f\nf", "f\nf", "t", "t", "f\nt", "f\nt", "t\nt", "t\nt", "y"],
        font: "SWRPG-Symbol-Regular",
        colorset: "red",
        system: "swffg",
      },
      "d12"
    );

    dice3d.addDicePreset(
      {
        type: "df",
        labels: ["\nz", "\nz", "\nz", "\nz", "\nz", "\nz", "z\nz", "\nZ", "\nZ", "Z\nZ", "Z\nZ", "Z\nZ"],
        font: "SWRPG-Symbol-Regular",
        colorset: "white-sw",
        system: "swffg",
      },
      "d12"
    );

    dice3d.addDicePreset(
      {
        type: "db",
        labels: ["", "", "s", "s  \n  a", "a  \n  a", "a"],
        font: "SWRPG-Symbol-Regular",
        colorset: "blue",
        system: "swffg",
      },
      "d6"
    );

    dice3d.addDicePreset(
      {
        type: "ds",
        labels: ["", "", "f", "f", "t", "t"],
        font: "SWRPG-Symbol-Regular",
        colorset: "black-sw",
        system: "swffg",
      },
      "d6"
    );
  } else {
    //genesys
    dice3d.addSystem({ id: "genesys", name: "Genesys" }, true);

    dice3d.addDicePreset(
      {
        type: "da",
        labels: ["", "s", "s", "s\ns", "a", "a", "s\na", "a\na"],
        font: "Genesys",
        colorset: "green",
        system: "genesys",
      },
      "d8"
    );

    dice3d.addDicePreset(
      {
        type: "di",
        labels: ["", "f", "f\nf", "h", "h", "h", "h\nh", "f\nh"],
        font: "Genesys",
        colorset: "purple",
        system: "genesys",
      },
      "d8"
    );

    dice3d.addDicePreset(
      {
        type: "dp",
        labels: ["", "s", "s", "s\ns", "s\ns", "a", "s\na", "s\na", "s\na", "a\na", "a\na", "t"],
        font: "Genesys",
        colorset: "yellow",
        system: "genesys",
      },
      "d12"
    );

    dice3d.addDicePreset(
      {
        type: "dc",
        labels: ["", "f", "f", "f\nf", "f\nf", "h", "h", "f\nh", "f\nh", "h\nh", "h\nh", "d"],
        font: "Genesys",
        colorset: "red",
        system: "genesys",
      },
      "d12"
    );

    dice3d.addDicePreset(
      {
        type: "df",
        labels: ["\nz", "\nz", "\nz", "\nz", "\nz", "\nz", "z\nz", "\nZ", "\nZ", "Z\nZ", "Z\nZ", "Z\nZ"],
        font: "SWRPG-Symbol-Regular",
        colorset: "white-sw",
        system: "genesys",
      },
      "d12"
    );

    dice3d.addDicePreset(
      {
        type: "db",
        labels: ["", "", "s", "s  \n  a", "a  \n  a", "a"],
        font: "Genesys",
        colorset: "blue",
        system: "genesys",
      },
      "d6"
    );

    dice3d.addDicePreset(
      {
        type: "ds",
        labels: ["", "", "f", "f", "h", "h"],
        font: "Genesys",
        colorset: "black-sw",
        system: "genesys",
      },
      "d6"
    );
  }

  //sw dice colors
  dice3d.addColorset({
    name: "yellow",
    description: "SWFFG Yellow",
    category: "Colors",
    foreground: "#000000",
    background: "#e1aa12",
  });

  dice3d.addColorset({
    name: "blue",
    description: "SWFFG Blue",
    category: "Colors",
    foreground: "#000000",
    background: "#5789aa",
  });

  dice3d.addColorset({
    name: "red",
    description: "SWFFG Red",
    category: "Colors",
    foreground: "#ffffff",
    background: "#7c151e",
  });

  dice3d.addColorset({
    name: "green",
    description: "SWFFG Green",
    category: "Colors",
    foreground: "#000000",
    background: "#127e12",
  });

  dice3d.addColorset({
    name: "purple",
    description: "SWFFG purple",
    category: "Colors",
    foreground: "#ffffff",
    background: "#6d1287",
  });

  dice3d.addColorset({
    name: "black-sw",
    description: "SWFFG black",
    category: "Colors",
    foreground: "#ffffff",
    background: "#000000",
  });

  dice3d.addColorset({
    name: "white-sw",
    description: "SWFFG white",
    category: "Colors",
    foreground: "#000000",
    background: "#ffffff",
  });
});

Hooks.on("renderGamePause", function (_application, element, _context, _options) {
  const pausedImage = game.settings.get("starwarsffg", "ui-pausedImage");
  if (pausedImage) {
    element.querySelector("img").src = pausedImage;
  }
});

async function registerCrewRoles() {
  const defaultArrayCrewRoles = [
    {
      "role_name":  game.i18n.localize("SWFFG.Crew.Roles.Gunner.Name"),
      "role_skill":  game.i18n.localize("SWFFG.SkillsNameGunnery"),
      "use_weapons": true,
      "use_handling": false
    }
  ];
  game.settings.registerMenu("starwarsffg", "arrayCrewRoles", {
    name: game.i18n.localize("SWFFG.Crew.Settings.Name"),
    label: game.i18n.localize("SWFFG.Crew.Settings.Label"),
    hint: game.i18n.localize("SWFFG.Crew.Settings.Hint"),
    icon: "fas fa-file-import",
    type: CrewSettings,
    restricted: true,
  });

  game.settings.register("starwarsffg", "arrayCrewRoles", {
    module: "starwarsffg",
    name: "arrayCrewRoles",
    scope: "world",
    default: defaultArrayCrewRoles,
    config: false,
    type: Object,
  });
  const initiativeCrewRole = {
      "role_name":  game.i18n.localize("SWFFG.Crew.Roles.Initiative.Name"),
      "role_skill": undefined,
      "use_weapons": false,
      "use_handling": false
    };
  game.settings.register("starwarsffg", "initiativeCrewRole", {
    module: "starwarsffg",
    name: "initiativeCrewRole",
    scope: "world",
    default: initiativeCrewRole,
    config: false,
    type: Object,
  });

  // Master list of languages selectable on actor sheets. Edited via the LanguageSettings menu.
  const defaultArrayLanguages = [
    "Galactic Basic",
    "Binary",
    "Bocce",
    "Bothese",
    "Durese",
    "High Galactic",
    "Huttese",
    "Mando'a",
    "Rodese",
    "Ryl",
    "Shyriiwook",
    "Sullustese",
  ];
  game.settings.registerMenu("starwarsffg", "arrayLanguages", {
    name: game.i18n.localize("SWFFG.Languages.Settings.Name"),
    label: game.i18n.localize("SWFFG.Languages.Settings.Label"),
    hint: game.i18n.localize("SWFFG.Languages.Settings.Hint"),
    icon: "fas fa-language",
    type: LanguageSettings,
    restricted: true,
  });
  game.settings.register("starwarsffg", "arrayLanguages", {
    module: "starwarsffg",
    name: "arrayLanguages",
    scope: "world",
    default: defaultArrayLanguages,
    config: false,
    type: Object,
  });

  // Currency denominations. Edited via the CurrencySettings menu; loaded into CONFIG.FFG below so
  // the manager, sheets, and other modules all read a single live config (mirrors CONFIG.DND5E).
  game.settings.registerMenu("starwarsffg", "currencies", {
    name: game.i18n.localize("SWFFG.Currency.Settings.Name"),
    label: game.i18n.localize("SWFFG.Currency.Settings.Label"),
    hint: game.i18n.localize("SWFFG.Currency.Settings.Hint"),
    icon: "fas fa-coins",
    type: CurrencySettings,
    restricted: true,
  });
  game.settings.register("starwarsffg", "currencies", {
    module: "starwarsffg",
    name: "currencies",
    scope: "world",
    default: {},
    config: false,
    type: Object,
  });
  game.settings.register("starwarsffg", "defaultCurrency", {
    module: "starwarsffg",
    name: "defaultCurrency",
    scope: "world",
    default: "",
    config: false,
    type: String,
  });

  // Overlay any GM-configured currencies onto the in-memory config. An empty setting means "use the
  // shipped default" (a single "glass" denomination defined in config/ffg-currency.js).
  try {
    const storedCurrencies = game.settings.get("starwarsffg", "currencies");
    if (storedCurrencies && !foundry.utils.isEmpty(storedCurrencies) && CONFIG.FFG) {
      CONFIG.FFG.currencies = storedCurrencies;
    }
    const storedDefault = game.settings.get("starwarsffg", "defaultCurrency");
    if (storedDefault && CONFIG.FFG?.currencies?.[storedDefault]) {
      CONFIG.FFG.defaultCurrency = storedDefault;
    }
  } catch (e) {
    CONFIG.logger?.warn?.(`Unable to load currency configuration: ${e}`);
  }
}

/**
 * Give a custom, Star Wars FFG tooltip when qualities, attachments, upgrades, etc are hovered (after sending to chat)
 * @param event
 */
export function itemPillHover(event) {
  event.preventDefault();
  const li = $(event.currentTarget);
  const itemName = li.data("item-embed-name");
  const itemImage = li.data("item-embed-img");
  const itemType = li.data("item-type");
  const itemRanks = li.data("item-ranks");
  let desc = li.data("desc");
  let descRanks = "";
  if (itemType === "itemattachment") {
    const rarity = li.data("rarity");
    const price = li.data("price");
    if (price) {
      desc = `<span class="statt" title="${game.i18n.localize("SWFFG.ItemsPrice")}"><i class="fa-solid fa-dollar-sign"></i>${price}</span>${desc}`
    }
    if (rarity) {
      desc = `<span class="stat stat-right" title="${game.i18n.localize("SWFFG.ItemsRarity")}"><i class="fa-solid fa-magnifying-glass"></i>${rarity}</span>${desc}`
    }

    // if the item has embedded mods, pull the data and add it to the description
    let modNames = li.data("mod-names");
    let modDescs = li.data("mod-descs");
    let modActives = li.data("mod-actives");
    if (modNames) {
      modNames = modNames.split("~");
      modDescs = modDescs.split("~");
      modActives = modActives.split("~");
      CONFIG.logger.debug(modNames);
      CONFIG.logger.debug(modDescs);
      CONFIG.logger.debug(modActives);
      let newDesc = `<hr><b>${game.i18n.localize("SWFFG.ItemMods")}</b>:<br>`;
      for (let i = 0; i < modNames.length - 1; i++) {
        if (modActives[i] === "true") {
          modNames[i] = `<i class="fa-solid fa-user-check" title="${game.i18n.localize("SWFFG.Installed")}"></i>&nbsp;${modNames[i]}`;
        } else {
          modNames[i] = `<i class="fa-solid fa-user-xmark" title="${game.i18n.localize("SWFFG.NotInstalled")}"></i>&nbsp;${modNames[i]}`;
        }
        newDesc += `<u>${modNames[i]}</u>:&nbsp;${modDescs[i]}<br>`;
      }
      desc += newDesc;
    }
  }
  if (itemRanks > 0) {
    descRanks = game.i18n.format("SWFFG.RanksCount", { ranks: itemRanks });
  } else {
    if (!["specialization", "signatureAbility", "itemattachment"].includes(itemType)) {
      descRanks = game.i18n.localize("SWFFG.Items.Popout.Label.NotRanked");
    }
  }
  let embeddedContent = `
    <section class="chat-msg-tooltip content">
      <section class="header">
        <img class="tooltip-img" src="${itemImage}"/>
        <div class="title">${itemName}</div>
      </section>
      <section class="description">
        ${desc}
      </section>
      <section class="ranks">
        ${descRanks}
      </section>
    </section>
  `;
  if (itemType !== undefined) {
    li.attr("data-tooltip", embeddedContent);
  }
}

/**
 * Install lazy entry points for the DataModel prune scanner.
 *
 * `tools/datamodel-prune-scan.js` is an IIFE that publishes `globalThis.scanDataModelPruning` when
 * it runs. Both documented invocations - `game.starwarsffg.scanDataModelPruning()` and the bare
 * `scanDataModelPruning()` - are replaced here with a stub that imports the tool on first call and
 * then hands off to the real implementation. The stub is async, so callers must await it; the tool
 * logs its own report and shows a notification either way.
 */
function registerPruneScanEntryPoint() {
  const runPruneScan = async (...args) => {
    await import("../tools/datamodel-prune-scan.js");
    const impl = globalThis.scanDataModelPruning;
    // The IIFE overwrites the global with the real function; if it somehow did not, bail loudly
    // rather than recursing into this stub forever.
    if (impl === runPruneScan || typeof impl !== "function") {
      throw new Error("starwarsffg | datamodel-prune-scan.js did not publish scanDataModelPruning");
    }
    return impl(...args);
  };

  globalThis.scanDataModelPruning = runPruneScan;
  game.starwarsffg = game.starwarsffg ?? {};
  game.starwarsffg.scanDataModelPruning = runPruneScan;
}
