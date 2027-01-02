# CLAUDE.md — starwarsffg

Guidance for AI assistants (Claude Code) working in this repository. Read this
before editing.

## What this is

`starwarsffg` — the **Star Wars FFG** game system for **Foundry VTT**
(`system.json`: id `starwarsffg`, version `6.0.46`, compatibility minimum 14 /
verified `"14.371"` — **V14 only**; V13 support was dropped in 5.0.27). Note `verified` is a full
build string, not a bare generation: Foundry only compares generations when the
value is an integer, so a build string must be bumped on each core patch release
or the launcher starts warning that the system is unverified. This is a maintained fork
descended from Jaxxa's implementation; upstream lives at
`StarWarsFoundryVTT/StarWarsFFG`.

**Write for V14 directly**: no `game.release.generation` branches and no fallbacks to
the names V14 replaced. Use `messageMode` / `applyMode` (not `rollMode` / `applyRollMode`),
`applyOperators` (not `performDeletions`), an ActiveEffect change's `type` (not `mode`),
and `label` / `visible` / `onClick(event, target)` on context-menu entries (not `name` /
`condition` / `callback`). Reading a deprecated accessor logs a warning even when you do
not use the value. Change lists carry `type: AE_TYPES.ADD` (config/ffg-active-effect-types.js; the numeric
`mode` is gone since 6.0.23). `RollFFG#toMessage` still takes a `rollMode` ("gmroll"), which
`messageModeOf` (helpers/message-mode.js) maps, since core's own map goes with V16.

The whole tree ships to end users as the installed system, so runtime assets
(`lib/`, `images/`, `fonts/`, compiled `styles/*.css`) are all version-controlled
on purpose — they are not build output to be regenerated.

## Repository layout

- `modules/` — all system JavaScript (ES modules, no bundler).
  - `swffg-main.js` — **primary entry point**; the `init` hook registers config,
    sheets, and DataModels. `dice-pool-ffg.js` is also loaded directly.
  - `actors/`, `items/` — Actor/Item documents and their sheets.
  - `apps/` — the ApplicationV2 bases every window is built on:
    `ffg-document-sheet.js` (actor/item sheets; bridges the legacy `getData` /
    `activateListeners` style onto `_prepareContext` / `_onRender`, and owns the
    submit pipeline, inline ProseMirror editors, tabs and drag/drop),
    `ffg-actor-sheet.js` (actor layer: drops, token controls) and
    `ffg-form-application.js` (settings/importer/editor windows, plus
    `executeInlineScripts`).
  - `datamodels/` — DataModels for every actor/item subtype. **Auto-generated
    from a former `template.json`; do not hand-edit** (see that folder's README.md).
  - `active-effects/active-effect-ffg.js` — `ActiveEffectFFG`, the customized
    Active Effects pipeline (suppression + apply overrides feed the dice pool).
  - `helpers/`, `apps/`, `config/`, `importer/` (OggDude/SWA import),
    `integrations/`, `settings/`, `tokens/`, `dice/`.
  - Spend Results' "next ally" grants wait in the combat flag `pendingNextCheck` until someone of that side acts:
    `_pendingClaimant` (a claim) or `handOver` (a roll dialog opened while that side's current slot is unclaimed).
  - `integrations/monks-combat-details.js` — wraps the module's `updateCombat` handler, which throws on a slot without a token.
  - `integrations/special-ammo.js` — FFG Star Wars Enhancements' Special Ammo (the module spends the
    rounds; the system applies them). The loaded ammo's Roll / Result / Dice modifiers join the
    weapon's pool in `DiceHelpers.getModifiers` (skill-scoped ones in `assemblePool` / the crew roll),
    and its damage / Critical / qualities ride on the roll as `RollFFG#specialAmmo`, laid over the
    weapon copy like Attack Boosts (`AttackBoosts.applyToItemData`'s `mark` / `flag` options). Ammo
    never brings Limited Ammo (`SpecialAmmo.sources`): a dart's own "Limited Ammo 1" was added to the
    launcher's, and the module counts the rounds anyway. Ammo with a weapon profile (a weapon, or gear
    switched from one, which keeps it in `flags.starwarsffg.weaponProfile`; `helpers/item-type-switch.js`
    is the item sheet's Use as Gear / Use as Weapon, the latter also for ammo that was always gear) REPLACES the launcher's base damage and Critical
    (`SpecialAmmo.profile`; sent as a difference so the launcher's modifiers and Attack Boosts still
    apply) and its qualities replace the launcher's same-named ones (a Z50's Blast 6 firing a Blast 4
    grenade is Blast 4; `getModifiers` skips the replaced ones' dice, `replacedQualityNames`). Ammo with
    no Critical rating zeroes the attack's (crit 0 = no Critical on the card or in Spend Results). Gear
    flagged as ammo has its effects suppressed (`isSpecialAmmoGearEffect` in active-effect-ffg.js) while
    the module's Special Ammo setting is on, and is ordinary gear while it is off: gear explodes Roll /
    Result / Dice modifiers onto EVERY skill. The setting does not reload, so `SpecialAmmo.register`
    re-prepares the actors carrying such gear when it changes. Other gear is never touched (a tool's
    modifiers reach `actor.system.skills`, which is what the Crafting Wizard reads). A reroll carries `specialAmmo` and
    `rerolled`, which the module reads to spend no second round. A Two-Weapon attack's second weapon
    carries its own ammo as `twoWeapon.specialAmmo` (damage / crit / qualities on its hits only, no
    dice in the combined check); the module spends and shows both. Module flags are read directly
    (`flags["ffg-star-wars-enhancements"]`), never through `getFlag`. Also here (6.0.0): ammo TYPES (`special-ammo.types` on
    the weapon, `ammo-data.type` on the ammo, beside the older `ammoFilter` names), the pickers (`decorateRollBuilder`,
    whose change rebuilds the pool through the dialog's own profile or, for crew gunnery, its `ammoRebuild`;
    `decorateActorSheet`; `dropOn`) and the counting (`supply`: unlimited unless the ammo, else the weapon, has Limited
    Ammo, shots used kept in `ammo-data.spent`; a Threshold is a magazine). The module calls these as `game.ffg.SpecialAmmo`.
    Whether a weapon may fire is `SpecialAmmo.problem` (`refuse` before opening a dialog: it lets one open while other ammo
    could be picked; `refuseRoll` at the Roll button), never `WeaponAmmo.isEmpty` alone. `runDry` (threat / despair) stamps
    `flags.starwarsffg.outOfAmmo` `{period, ammo}` with TalentUses' encounter period.
    A round's own rules (6.0.30, type `flechette`): `helpers/anti-vehicle.js` says what is Anti-Vehicle (the round's rides the record as
    `antiVehicle`), `config.smallTargetSetback` is read by `ItemRules.extras` from the weapon or its round, and `mismatch` is the dialog's hint.
    What a loaded weapon amounts to (6.0.31) is `forRoll` + `applyToItemData` and nothing else: `rowStats` (sheet rows, through the
    `weaponRowStats` Handlebars helper and `ffg-weapon-stats.html`; the eye button is `_beforeAmmo`, per client, not stored) and `fired(weapon)` go
    through them. Code that asks which qualities a weapon IN HAND has calls `WeaponQualities.fired` / `SpecialAmmo.withAmmo`, not `qualities`
    on the item; a card's copy has the ammo's already. `damage.wielder` holds what the wielder adds, which a round does not bring along. On a roll
    the ammo is laid BEFORE the Attack Boosts.
    A weapon holds `SpecialAmmo.magazineSize(weapon)` shots (6.0.32, module on or off): Enable Ammo's maximum, else `config.magazineSize`, else its
    Limited Ammo; never read `limitedAmmo` for that. The shots fired are `flags.starwarsffg.roundsUsed`, read through `rounds(weapon)` `{count, capacity, max}`
    (which also answers for Enable Ammo and a Mixed Load). The SYSTEM takes the shot's round off the weapon (`takeRound`, which goes through the GM where
    it must): any new path that makes an attack without the roll dialog calls it. The module takes the round off the ammo carried, and `carriedRounds`
    COUNTS the rounds in the weapon. Whatever else uses a round up takes both, through `_take` / `_giveBack` (Linked / Auto-fire's `extraRound`, the
    sheet's - and + in `changeRounds`), inside `_queue`; nothing in there may call a method that queues itself, or it waits forever.
    `hasMagazine` leaves grenades out. An early `reload` / `load` loses what is left in a magazine (6.0.33, `_lost`, `loadsByHand`) and asks first.
    `openAdjust` (6.0.34) sets all of these by hand; `config.roundsPerItem` on the AMMO is how many rounds one item holds (`ownSize`: that, else its
    Limited Ammo, else the weapon's magazine size). Never read an ammo item's `limitedAmmo` for that.
    Code that copies a part of an ammo stack resets `ammo-data.spent` in the copy (`StackHelpers._portion`).
    `reload` is free; what charges for one passes `pay`, called once nothing can stop it (never charge first), and `announce: false` when it posts a card
    of its own. The Reload buttons go through `_reloadByHand` (`CharacterPilot.payManeuver` / `refundManeuver`). A reload's Undo needs `flags.starwarsffg.reloadId`
    and an unchanged `_loadRecord`: a new flag that a reload changes belongs in there.
    Mixed Load (6.0.17, `special-ammo.mixed` + `loads`): several kinds in one weapon, capped by its Limited Ammo. Read it through
    `loadout`, never `loads`; `roundsLeft(ammo, weapon)` is then what is IN the weapon and `carriedRounds` what is carried. Loading only
    reserves: the module calls `spendLoaded` BEFORE it takes the round off the stack (after it, the count is already cut to the stack).
  - `integrations/stylish-action-hud.js` (6.0.11; soft dependency) — adapter (cards, action menu) and "Datapad" theme for the Stylish
    Action HUD module, through its public hooks only: the module is protected, so never edit or copy its files. Rows are rebuilt for every
    drawing and click, each with a `run` that goes through `CharacterPilot.act` / `DiceHelpers`, so never add a second way to do something
    there. Row ids sit inside inline handlers: only letters, digits and "-%._" (`rowId`). Item and talent lists follow the sheet's order and tabs (`sheetGroups`, `underHeaders`). The module takes the slot's roller for whoever acts;
    `fixTurn`, `drawStrip` and `onEndTurn` go by the claimant, redrawn from MutationObservers since the module announces no redraw.
    `drawPlaceButtons` (6.0.20) hangs Move / Reset over the cards, or over the action menu when nobody has a card. The cards are a row
    everywhere (`ffg-ah-row`; `ffg-ah-centered` while nobody chose a place): dragging, resizing and saving are the module's own and measure the row as
    drawn, so `placeRow` leaves it alone meanwhile (`HELD`) and never lets a chosen size change its shape.
    `styles/ffg-action-hud.css` is appended as a `<link>`, NOT listed in system.json: the module's styles are in a stronger CSS layer. Its
    layered `!important` rules still win over ours. What a card shows is stored once, when the module first runs in a world, and an empty list is never filled again: `fillEmptyCards` does. The module replaces its whole card layer on a refresh, so the place of the row above
    the hotbar (`placeRow`) is written as classes and variables on `#interface`, never on the layer. `apps/playing-tonight.js` (who has a card; world setting `playingTonight` `{order}`, since
    the module stores only the actors shown). `helpers/medical-items.js` is the one place a stimpack / patch use is worked out (and who applies it: the Specialization talents are the healer's).
  - `helpers/item-rules.js` — rules an item carries in `flags.starwarsffg` (5.0.26), written by modules (the
    Crafting Wizard): `critRollModifier` (Apply Crit), `spendCosts` / `incomingSpendCosts` (weapon-qualities.js'
    activation costs and Spend Results' table options, by quality key or option id; the incoming ones from the
    target's equipped items) and `fallReduction` (Hazards). Loaded ammo's ride its `specialAmmo` record (`critRoll`,
    `spendCosts`, `threatOptions`), copied in `SpecialAmmo.forRoll`. Also: `firstCheck` entries (scope once / encounter /
    session / always / next; `optional` ones are roll-dialog tick boxes; used ones stamped in `firstCheckUsed` with
    TalentUses periods) and `attackSituations` / `incomingAttackSituations`, laid over the pool by `ItemRules.layer` in
    `RollBuilderFFG#_effectivePool` and charged in `ItemRules.afterRoll`; `weaponModes` (the dialog's Mode select, merged
    into the Attack Boosts by `withMode`); `threatOptions` (Spend Results' "item" group, "ir-..." automations);
    `damageRules` (Apply Damage / Apply Crit); `grantsTalents` (`ActorFFG#_addGrantedTalents`, both talent lists);
    `incomingCritRating` / `incomingCritRoll` / `healDifficulty`; Ion's `ionShielded` / `ionSlowBoot` / `ionReboot`; droid
    actor flags. An item counts only while `working` (equipped, not ion-disabled, not Major damage). Spend Results options also come from carried gear (`carriedGear`), never a cybernetic (`config.countsAsCybernetic`), which works only installed. The "next-dice" GM
    bridge op pushes a `scope: "next"` entry onto another player's actor.
  - `helpers/signature-abilities.js` (6.0.9: signature ability cards on the Talents tab, their Use button, and the card it leaves in chat, flag
    `signature`; what is needed - check, Destiny Points, uses, duration - is read from the wording by `signature-text.js`; uses are counted in
    `flags.starwarsffg.signatureUses`). What each ability DOES is `helpers/signature-rules.js`, one function per ability, under the Talent
    Automation toggle: upgrades are found by NAME (older data sets' names are listed beside the current ones), so a renamed upgrade needs a
    change there. Its markers are "talent-sig-..." with `signatureFx`, never `forceFx` (whatever ends Force powers would end them), and reuse
    the Force powers' marker flags; its own flags are listed in its header and read by Apply Damage, Apply Crit, the Pilot, item-rules and
    `ActorFFG#_addGrantedTalents`. `helpers/signature-dice.js` changes dice already rolled (reroll, turn a face, remove), as a new card.
    The chat strip's class is `ffg-signature-strip`: ForcePoints catches every click in an `ffg-force-strip`.
  - `helpers/item-damage.js` — Minor / Moderate / Major on any item (5.0.26): `system.status` on weapons, armour and ship
    weapons, `flags.starwarsffg.itemDamage` on gear (the Crafting Wizard's older `flags.swffg-crafting.toolDamage` + name
    tag are read and migrated on the next write). Writes go through the "item-damage" GM bridge op, which allows only the
    status / damage / quality fields and the name. `applyToActor` (from `ActorFFG#prepareDerivedData`) takes defence and
    soak off for damaged armour and adds gear's setback / difficulty; `suppresses` (read by `ActiveEffectFFG#isSuppressed`)
    covers Major and a `sessionLock` item not paid for this session. The sheet's wrench badge calls
    `game.swffgCrafting.openRepair` when the module is there.
  - `helpers/tree-show-more.js` - tree boxes (specialization, Force power, signature ability) are as tall as their text: give
    nothing inside `.talent-grid` a fixed or percentage height. Texts over 6 measured lines are shortened behind Show More; the
    opened box (one, kept on the sheet instance) hangs over the row below by a negative margin. Texts are measured
    again when the grid's width changes (`setPosition`, and a ResizeObserver for a tab being opened). A signature ability's
    header holds a `.talent-grid` too (its uplinks): select `.sheet-body .talent-grid`.
  - `helpers/weapon-ammo.js` - the rounds a weapon tracks (Enable Ammo): `system.ammo` on personal weapons, `flags.starwarsffg.ammo`
    on ship weapons (their model has no field). Go through `WeaponAmmo`, never `system.ammo` directly.
  - `helpers/creature-size.js` - `CreatureSize`: a creature's silhouette (sheet flag, else an ability named "Silhouette N", else the
    species' text; `recorded` is null when nothing states one, and callers fall back on the token's footprint) and a mount's speed /
    handling (`flags.starwarsffg.mount`, sheet option `enableMount`).
  - `helpers/sunder.js` (house rules, `enableSunderRules`): a vehicle is Sundered only by an attack that damages it (`blocked`: worked out
    from the card, or `flags.starwarsffg.vehicleDamaged` from Apply Damage); for a PC or nemesis, Sunder posts a card (`flags.starwarsffg.sunder`)
    and damages nothing until it is answered. The active GM carries answers out (query `starwarsffg.sunderAnswer`); the rising price is
    `flags.starwarsffg.sunderResist` `{period, count}`. Other small house rules: `CRIT_ACTIVATION_MAX` (weapon-qualities.js), `helpers/flashback.js`
    (Character Pilot button), Precision Strike's `precisionStrikes` record and `ApplyCrit.critReduction`, `rhetoricPeriod` (talent-tactics.js), and
    Anti-Vehicle weapons (`isAntiVehicle` in anti-vehicle.js, `scaleHit` in apply-damage.js: go through `scaleHit`, never multiply by the scale yourself).
  - `helpers/last-stand.js` (house rule, `enableLastStand`): a PC going past the wound threshold gets a card (Go Down / Surrender /
    Sacrifice). The crossing is told by the `ffgWoundsBefore` update option its preUpdateActor hook adds; an update that undoes a
    hit passes `ffgNotDown`, one that adds a bonus to the going-down Critical `ffgDownBonus`. Anything that offers its own Critical
    for crossing must ask `LastStand.asks(actor)` first (Hazards does). Dead / The End is Nigh on a PC are counted on the Death
    Tracker there (`helpers/death-tracker.js`, shared with the sheet); crit-automation leaves both to it (`deathIsTracked`).
    A talent that replaces or cancels a Critical passes `undone: true` with gm-bridge's "heal-crit", which takes the dot back.
    Actor flags: `lastStand` (surrendered / sacrificed; read it through `LastStand.record`), `resurrected`.
  - **Characteristic dice modifiers** ("Characteristic Boost" ... : `characteristicDiceFields` in config/ffg-modifiers.js) write Active
    Effects on `system.characteristics.<C>.dice.<field>`, which no model declares; `ActorFFG#_applyCharacteristicDice` lays them over the
    skills after `_prepareSources`. Vehicles have no skills: a ship weapon's come in through `DiceHelpers.applySkillModifiers`.
  - `helpers/boost-cap.js` (6.0.20, house rule `enableBoostCap`): four boosts on a check, laid over the finished pool LAST in
    `RollBuilderFFG#_effectivePool` (after everything that adds dice) and in initiative. What goes over it (`over`): Talents panel options
    with an encounter / session `period`, `talentCombat.boostOver`, markers whose talent says once per encounter / session, the dialog's tick
    box. A new once-per-encounter boost that is not a panel option has to add itself to `boostOver`.
  - `helpers/built-in-weapons.js` + `config/ffg-built-in-weapons.js` (6.0.20): the weapon an attachment carries, an ordinary weapon item flagged
    `flags.starwarsffg.builtIn` `{host, attachment}`. The profile is `builtInWeapon` on the attachment (importer, or a weapon dropped on its
    sheet), else the table by name. Options for that weapon (`isBuiltInOption`, flag `forBuiltIn`) are left out of the host by `workingAttachments`
    and sit on the weapon in the entry `OPTIONS_ID`. A built-in weapon never carries another: that entry has the attachment's
    name, and reading it as one made weapons without end.
  - `helpers/holsters.js` (6.0.27): Integrated Holsters. The picks are on the ARMOUR, `flags.starwarsffg.holsters` `{weapon id: count}`; read
    them through `Holsters.loadout` / `holstered(actor)`. Code that adds up carried weight must leave out `holstered` (Burly does).
    A drawn (equipped) weapon weighs again. What fits depends on Burly, so nothing may ask before the actor's talent list is built (`applyWeight` runs after it).
    The attachment's +4 threshold / +4 encumbrance are worked out there unless it has modifier rows for them, so giving it such rows is safe.
  - **Loose attachments**: an `itemattachment` may be owned by an actor. Its effects are suppressed (`ActiveEffectFFG#isSuppressed`)
    until it is dropped on a weapon / armour sheet, which takes one off the carried stack (`ItemSheetFFG#_onDropItem`).
  - **Table tools** (each behind its own toggle in Configure Settings → Table
    Tools): `apps/roll-request.js` (GM roll requests, sent as a whispered chat
    card), `helpers/spend-results.js` (spending advantage/threat/triumph/despair
    from a roll card; at most two boosts passed on per check, the `passedBoost` limit. Out of
    combat a passed-on die waits in `helpers/passed-dice.js`: a world setting written by the active
    GM, laid over the next same-side character's roll dialog by `RollBuilderFFG#_effectivePool` and
    claimed over the `starwarsffg.claimPassedDice` query when the Roll button is pressed),
    `helpers/bond-invocation.js` (house rule: spend a Destiny
    Point to add a Stylish Relationship Tracker bond's symbols to a roll; it
    rewrites the stored roll, so everything reading `roll.ffg` follows),
    `helpers/destiny-reroll.js` (house rule: a paid, per-session reroll; a
    separate menu entry - the plain Reroll stays free for talents),
    `apps/gm-destiny.js` (house rule: the GM's own Destiny Point spends on NPCs, at the end of a PC's turn - attack,
    maneuver, Force power, contesting an effect - or any time, cleansing four Critical Injuries. "The end of a PC's turn"
    is read off the slot claims by `GmDestiny.moment`, never stored; rolls are paid for in the dialog's `onRolled`.
    Maneuvers go through `CharacterPilot.performManeuver(actor, action, {pay, ready})`, shared with the Pilot. Burn's and
    Ensnare's effects carry `flags.starwarsffg.quality`, so Ensnare can be told from any other Immobilized),
    `helpers/flyns-echo.js` (house rule: a new session - the destiny tracker's
    Start New Session - rolls 1d10 against each Force-using PC's Force Presence and applies the Flyn's
    Echo statuses (ids `starwarsffg-pull-force-light/-dark`). They have NO changes and last until the next
    check with Force dice (`flags.starwarsffg.duration: "forcePower"`): `RollBuilderFFG#_effectivePool`
    lays the pips over such a pool and the roll uses them up through gm-bridge's roll-costs. A combat starting and the end of an
    encounter re-apply the session's results. Majority points above the roll give the OTHER side's pip, below it the
    character's own, equal or no majority both: everybody has an echo),
    `helpers/weapon-qualities.js` (Cumbersome and Unwieldy, added together by `handlingPenalty`, Auto-fire and
    the active qualities), `helpers/blast.js` (Apply Blast on the card once Blast is bought: everyone
    engaged with the target - the target too on a miss - each soaking it; a minion or vehicle group per
    member, (damage - soak) x members, the member hit left out on a hit; shares Apply Damage's
    `scaleProfile` / `resolveHitDamage`), `helpers/ramming.js` (house rule: the Vehicle Pilot's Ram button rolls the driver's piloting check
    as a made-up weapon flagged `flags.starwarsffg.ram`, faced with melee defence, so the normal card buttons work:
    speed x 5 damage, triumph-only Critical or one at +10 per speed in place of the damage (`ramResolved` on the
    card), Blast speed + silhouette as a quality, the vehicle's system strain charged at the roll; people and
    creatures only, vehicle-on-vehicle collisions are not automated), `helpers/attack-boosts.js` (the roll dialog's Attack Boosts: one-attack damage /
    Critical / quality changes (a fixed list of 15 qualities), kept on the roll as `RollFFG#attackBoosts` and laid over the
    embedded weapon copy in `render` and `fromData`, so the card, Apply Damage / Crit and Spend Results
    follow; a marker flag stops a copy being boosted twice), `apps/character-pilot.js` (turn bookkeeping panel; maneuvers granted on top
    of the turn's own are `flags.starwarsffg.pilot.granted` `{key, count}`, given through `grantManeuver` or gm-bridge's
    "grant-maneuver" op, for the round; an automated talent is run through `CharacterPilot.runTalent`, never `TalentActions.run`
    directly, so its action or maneuver is counted), `helpers/talent-cards.js` (Use buttons on talent rows and on talent cards
    in chat, flag `talentCard`; `entriesFor` matches a name to its Pilot entries), `helpers/defense-prompt.js` (Dodge and the other
    talents used "when targeted" asked for per attack: `before` runs in the roll dialog's Roll click ahead of the pool snapshot, asks
    over the `starwarsffg.dodgePrompt` query, and the target's own client pays), `helpers/block-prompt.js` (Block / Deflect and the
    other talents used once hit, asked for when Apply Damage opens; what changes the damage is filled into its fields and tick
    boxes, and Apply Damage does the paying; `attachBlast` asks for Hit The Deck over Apply Blast) and `helpers/hit-talents.js` (what
    those talents do: the moves are paid on the defender's client; a hit somebody else takes is written on the card by the active GM,
    `attack.targets` + `attack.redirects`, which `attackTarget` follows. `ApplyDamage.show`'s `moved` opens the window for them;
    Barrel Roll goes through the Block fields' maths, for one price),
    `apps/combat-carousel.js` (initiative strip in `#ui-top`),
    `apps/relationship-web.js` (every Stylish Relationship Tracker bond drawn as one
    web, Fabula Ultima style; reads the tracker only through its public API, and adds
    a launcher to the tracker's frameless archive window, which it swaps with. The
    API's `userId` only works for your own user unless you are a GM, so the bonds a
    player sees beyond the tracker's rules are computed by the active GM and fetched
    over the `starwarsffg.relationshipWebShared` query; test that path from a real
    player login, a fake user on the GM's client hides it),
    `apps/improvised-detonation.js` (builds the Improvised Detonation talents'
    explosive: difficulty, Supreme qualities, the check, damage; the device is
    flagged `fixedDamage`, which the weapon card, Apply Damage and Blast honour
    by not adding a later roll's successes),
    `helpers/improvised-weapons.js` (Table 6-5's Small / Medium / Large templates, added from a
    bottle button in the sheet's weapon header; flagged `flags.starwarsffg.improvised.size`. One
    automatic threat in `DiceHelpers.assemblePool`; a despair or two threat set `improvised.broken`
    after the roll, refused by `getWeaponStatus`. Pit Fighter talents: Creative Killer's crit / damage
    in `ActorFFG#prepareDerivedData` (also for weapons named "(Improvised)"), Killer Instincts' Pierce
    merged into the roll's Attack Boosts, Anything Can Kill as a Survival check whose card builds the
    weapon, its Improved version as a roll dialog tick box),
    `settings/defense-skills-settings.js` (extra skills that face defence),
    `helpers/aim-maneuver.js` (the roll dialog's Aim row, and the dice of ion.js's Called Shot: up to 2 aims, 3 with Dead-Eye,
    those waiting on "Boost Next Check" (`TalentAttacks.heldAims`) included. Priced by `CharacterPilot.planManeuvers` and taken
    after the roll by gm-bridge's "take-maneuvers"; "Pay the Strain" unticked is its `free`. Code that adds maneuvers to a
    check goes through those two. Out of combat, or outside the turn, a check is a turn of its own (earlier aims count in it as `before`) and only
    granted maneuvers are recorded),
    `helpers/attack-minimum.js` (house rule: an attack on a targeted actor has at least one difficulty die. Carried as
    `DicePoolFFG#minDifficulty`, read by `upgradeDifficulty` and laid over the finished pool in `RollBuilderFFG#_effectivePool`,
    never into the edited `dicePool`; what an attack is comes from `DiceHelpers.attackKind`, so a bare Melee check is none, and a
    skill set to face defence is one only when rolled from a sheet, `attackSkill`),
    `helpers/two-weapon.js` (Two-Weapon Combat: a Second Weapon dropdown in the roll dialog that
    rebuilds the pool through the dialog's own skill / characteristic swap and adds the extra
    difficulty in `reapply`; the second weapon rides on the roll as `RollFFG#twoWeapon`, its hits are
    `secondHits` in the Spend Results record, and Apply Damage / Apply Crit ask which weapon. Paired
    Weapons counts only on BOTH weapons; the one-handed rule is ignored at this table. Martial Prowess,
    `helpers/martial-prowess.js`, is part of `TwoWeapon.plan`: it swaps the skill of each weapon and is paid for each;
    `app._twoWeapon.before` is the primary weapon's pair WITHOUT it.
    Since 6.0.20 the check counts as the original one: `overrides.countsAs` gives `assemblePool` the original skill's dice with the swapped skill's rank.
    Shared Memories does the same (6.0.39); an open dialog says which skill in `app._countsAs`),
    `helpers/first-strike.js` (targets that have not acted yet: `hasActed` - a slot claimed in any
    round, nobody outside combat or outside the tracker; Quick Strike's boost and Shoot First's tick box
    ride on AttackModifiers.personal, Sorry About the Mess is `RollFFG#critReduction`, laid over every
    weapon copy of the roll like Attack Boosts),
    `helpers/ion.js` (house rules for the Ion quality: Apply Ion on the card picks one of the target's
    equipped items (1d# or the roll dialog's Called Shot, kept as `flags.starwarsffg.attack.calledShot`),
    then a Resilience / Mechanics / Sysops check whose difficulty steps up per success this session (the
    destiny-session session id) or the item gets `flags.starwarsffg.ionDisabled`: its Active Effects are
    suppressed in `ActiveEffectFFG#isSuppressed`, a weapon is refused by `getWeaponStatus`, and the
    Encounter Recovery counter moving sweeps it back. Antique droids add a crit (+10 merged through
    Apply Crit); vehicles get a Component Hit crit named after an AoR 7-10 / 7-11 component),
    `helpers/talent-automation.js` (Talent Automation, its own toggle: Exploit Weakness / Design Flaw through
    `AttackModifiers.personal` (so Situational Attack Modifiers must be on; Design Flaw's advantage reaches the
    pool as `assemblePool`'s `extraAdvantage`), Iron Body's Brawl crit in `ActorFFG#prepareDerivedData`, Burly
    (Cumbersome in `WeaponQualities.cumbersomePenalty`, the weight of weapons equipped or carried off the carried total; never on the weapon), Master
    Grenadier's Blast cost and Powerful Blast's damage in weapon-qualities / blast.js, Confidence in the fear
    check, Rapid Reaction / Eyes and Ears Everywhere in `CombatFFG#rollInitiative`. Signature Vehicle: the
    character's `flags.starwarsffg.signatureVehicle` (a vehicle uuid), chosen from the talent row's ship button,
    puts one Active Effect on the vehicle (`flags.starwarsffg.signatureVehicle.actorUuid`) that the client
    changing the character's talents keeps in step),
    `helpers/talent-options.js` (same toggle: the roll dialog's Talents panel of strain tick boxes /
    counters - skill swaps go through the dialog's own profile selects, choices are laid back after a rebuild
    (`reapply`), ride a sent pool as `talentOptions`, and are charged and stamped in `afterRoll`; Exceed
    Specifications' item-damage spends are `exceedSpecs` automations in Spend Results),
    `helpers/talent-combat.js` and `helpers/talent-actions.js` (same toggle, tiers 3-4: talents as markers -
    ActiveEffects whose `flags.starwarsffg.tool` is "talent-..." (`MARK`), put on through gm-bridge's "status" op
    and taken off with its "remove-marker" op, which deletes only "talent-..." tools. `TalentCombat.situation` reads
    the markers around a check into extras that `assemblePool` lays over the pool (`talentExtras`) and the roll
    builder consumes in `afterRoll`; incoming upgrades ride `flags.starwarsffg.incomingUpgrades`, read by
    `attackUpgradesAgainst`. Turn lifetimes are status-effects' `untilNextTurnStart` / `untilEndOfTurn`. The Pilot's
    Talent Actions section is `TalentActions.entries`; talent checks carry `flags.starwarsffg.talentAction` and get an
    Apply button (`.ffg-talent-action-button`), Precision Strike a crit-card button (`.ffg-precision-strike`), both
    clicked through page-wide capture listeners and drawn from swffg-main's chat hook. Encounter markers carry
    `talentEncounter` (the Encounter Recovery counter), session ones `talentSession`; the active GM sweeps them, and
    restores Master of Arms' weapons (`flags.starwarsffg.masterOfArms`), when either moves. A player's write to an
    unowned weapon goes through the `starwarsffg.talentItem` query, a Destiny Point through `starwarsffg.talentDestiny`),
    `helpers/talent-checks.js` and `helpers/talent-rerolls.js` (same toggle, tier A of the compendium survey: more
    Talents panel options - characteristic / skill swaps (a swap may pick from `modes`), the Master talents, dice for
    strain or a Destiny Point (`destiny`, paid at the roll), Raise the Stakes / Showboat (`after`: symbols written into
    the stored roll, marked `postRoll` so `dice/reroll.js` drops them); Point Blank / Prey on the Weak (damage on every
    hit) / Persistent Targeting / Multiple Opponents read in `TalentCombat.situation`; a Talent Reroll chat-menu entry
    keyed on the card's `flags.starwarsffg.check.skill`, which marks the old card `destinyRerolledAs` like a Destiny
    Reroll),
    `helpers/talent-attacks.js` (same toggle, tier B: attack talents. Pierce from aiming and markers rides
    `TalentCombat.situation`'s `pierce`, merged as an Attack Boost; Talents panel options may carry `critBonus`,
    recorded on the card as `flags.starwarsffg.talentCritBonus`; a "talent" group of Spend Results options whose
    automations are "tb-..." types (Heavy Hitter rewrites the stored roll to add Breach); `critBonus` / `critCost`
    feed Apply Crit and the Critical cost, `unstoppable` the crit roller; Juggernaut / Survivor's Instincts are
    `.ffg-talent-crit` buttons on the crit card (capture listener, `starwarsffg.talentCritCard` query for a card
    the player does not own); Destiny Point damage talents and Overkill live in Apply Damage),
    `helpers/talent-tactics.js` (same toggle, tier C: Pilot check actions ("tc-..." keys, `rollTalentCheck`, applied
    through `TalentTactics.apply` from the card's Apply button) and maneuvers, each leaving a marker through `mark()`
    whose `life` is the talent's own wording: `once`, `thisRound`, `untilNextTurnStart`, `untilEndOfNextTurn` (+
    `extraTurns`, kept armed past a turn end), `untilEndOfTurn`, `rounds`, `encounter`, `session`; out of combat a
    turn / round lifetime becomes the encounter. `TalentTactics.situation` turns markers into dice extras laid on by
    `applyExtras`; incoming upgrades may be `incomingUpgradesRanged` / `incomingUpgradesMelee`.
    Heavy Stance: marker `TMARK.heavyStance` with `stanceRound`; `stanceCost` is read by the quality and Critical costs, `mayMove` by the Pilot),
    `helpers/talent-reactions.js` (same toggle, tier D: defender talents - "tr-..." Pilot / Vehicle Pilot entries,
    Spend Results options on a foe's roll (`talent-tr-...` ids, `tr-` automations), Apply Damage soak talents and a
    reaction card after the damage (`.ffg-talent-reaction`, capture listener), crit-card offers merged into
    talent-attacks' `_critOffers`, initiative / recovery / Medicine hooks, Lateral Thinking in Talent Reroll.
    Martyrdom upgrades nearby allies' next check (from the card or the Pilot); Don't Shoot The Messenger adds a despair to the
    attack's stored roll, offered on a soaked hit too; Test of Mettle rewrites the attack's stored roll, a player's through the
    `starwarsffg.talentRollRewrite` query. Rebuke uses TalentUses' code-only "turn" period),
    `helpers/talent-mystic.js` (same toggle: the Mystic beta folios' talents, written to the Rene set's wording but found by
    name, so any set's. "tm-..." entries, markers `MMARK` ("talent-tm-..."). "Force rating" there is the UNCOMMITTED dice; a
    talent that commits dice raises `forcePool.value` and its marker holds `flags.starwarsffg.dice`, dropped when the dice are
    taken back on the sheet. `checkExtras` / `notice` serve checks opened outside `rollSkill` (roll requests, talent checks);
    Nature's Balance's Critical rides `RollFFG#critReduction` (first-strike.js); Spiritual Weapon (Supreme)'s qualities go
    through `TalentAttacks.addQualities`, recorded on the card as `spiritualQualities`),
    `helpers/talent-spy.js` (same toggle: the Spy talents reworded in December 2026, "ts-..." entries, markers `SMARK`. Whether
    a check is an interrogation or uses a contact network is the table's call, so everything is offered, nothing applied by
    itself. A Talents panel option may carry `data`, which `chosen` hands to its own helper (False Trail's card flag
    `falseTrail`). Results are changed through `_rewrite`; a player changes a card they do not own over the
    `starwarsffg.accordingToMyDesign` query. Its and the Mystic helper's `connect(SpendResults)` run at INIT: the chat log
    draws its cards before `ready`, and before the canvas can measure a range, hence `_redrawCards`),
    `helpers/talent-seeker.js` (same toggle, 6.0.43: the Executioner and Hermit folios, "se-..." entries, markers `SEMARK`; its header lists them. Empowered
    Companion's copies ("talent-se-copy-<effect id>", flag `empoweredBy`) and Nature's Fury's wounds are the active GM's, from effect / token / combat hooks.
    Cloaked in the Force is in force-talents' `COMMITS`) and `helpers/animal-companion.js` (who a character's companions are, `flags.starwarsffg.animalCompanions`
    uuids, and their Critical rating and defense: code that reads a target's defence for an attack adds `AnimalCompanion.defence(actor, token)`),
    `helpers/talent-swashbuckler.js` (same toggle, 6.0.19: the Swashbuckler folio, "sb-..." entries and automations. Versatile
    Fighter is part of `TwoWeapon.plan`: its tick box swaps the whole profile to the primary weapon's, so toggling rebuilds the
    pool (`replan`). Bladeslinger (Improved) is a Dodge prompt tick whose dice are put in place of the attack's Average
    difficulty by `oppose`; its card after a miss disarms through gm-bridge's "drop-weapon" op. Parting Shot is offered from
    `preUpdateToken` / `updateToken` on the client that moves the token),
    `helpers/talent-misc.js` (same toggle, 6.0.19: what a scan found left over, "tx-..." entries and automations, markers `XMARK`;
    its header lists them. `afterDamage` / `felled` / `_onCrit` are the three ways a foe is seen to go down or be injured. Congenial
    as a target is the "social" kind of `defense-prompt.js`. A `critRestrict` marker with `fromNextTurn` does nothing in the turn
    it was made. Optical Camo and Blink Dash are in pc-abilities.js (camo is an Alter-style `forceConceal` / `forceSituation`
    marker), Wookiee Rage as well: `_syncRage` switches the table's own abilities; without modifiers of their own it is
    `Traits.rage`, from the species' "Rages when Wounded" too, laid on the Brawl / Melee weapons by `ActorFFG#_applySkillDamage` and nowhere else;
    a wound change does not redraw the sheet, so `ActorSheetFFG#_refreshRage` does when the rage starts or ends),
    `helpers/talent-veterans.js` (same toggle, 6.0.19: "tv-..." entries and automations, markers `VMARK`; its header lists the
    talents and where each comes up. A target is a droid through `_isDroidTarget`, which also reads "droid" / "Antique" (Zyraitix'
    word for droids) in an NPC's name. Defensive Driving is an effect on the vehicle, kept in step by the active GM and taken off
    at start-up when the toggle is off),
    `helpers/weapon-timing.js` (6.0.19, the Weapon Qualities toggle: Stun Setting, Slow-Firing, Prepare, Guided; the record is
    `flags.starwarsffg.timing` on the weapon, written through gm-bridge's "weapon-timing" op. Nothing is blocked, the Roll button asks),
    `helpers/long-recovery.js` (6.0.19: bacta, oil bath, a week of rest, from the sheet's Rest window),
    `helpers/collisions.js` (6.0.19: vehicle against vehicle or terrain, AoR's rules; Ram opens it for a vehicle target),
    `helpers/species-choices.js` (6.0.19: `flags.starwarsffg.speciesChoices` / `speciesWeapons` written by the species importer, the
    answers in `speciesPicks`; subspecies are one more choice. Copies from before have none and are never asked),
    A target's effect on the Critical rating (Massive, Cybernetic Frailty, Center of Being) is read through
    `ItemRules.critRatingAgainst(crit, target, {options, item})`; Massive is the vehicle's sheet option `config.massive`. gm-bridge's
    "damage" op changes a shield zone's STORED value (never the shown one), which may go below zero,
    `apps/import-review.js` + `helpers/copy-sync.js` (Review Updates after an OggDude import: copies in
    the Items directory and on sheets that the import left out of date, approved by the GM and updated in
    place. A three-way compare: the importer records a hash of each changed field's old value in the entry's
    `flags.starwarsffg.importPrevious`, so a copy equal to an earlier version is out of date and one equal
    to neither is customized and kept. Modifiers compare by value, never by key. The importer also keeps
    non-default compendium images (`lost` on a compared field: working modifiers, named qualities and hand-written option names the compendium's version would take away; such a
    field, and every field of a copy with a name of its own, is off by default), flags the entries a run adds (`importAdded`), and skips entries the GM
    deleted from an import compendium (world setting `importDeletedEntries`, recorded by delete hooks).
    Named qualities are looked up in an Item Modifier compendium (`oggdude*mods`), which OggDude data sets
    almost never allow (ItemDescriptors.xml is not exported). A key none holds falls back on the world's own
    quality item of that name (the Items directory's "Qualities": copies match it exactly), then OggDude's
    built-in list `importer/oggdude/item-descriptors-data.js` (`ImportHelpers.builtInQuality`; the importers
    pass the item kind for "Cortosis (Weapons)" / "(Armor)"). So `ImportRun.hasDescriptors()` is always true:
    imports write qualities and Review Updates compares them; before 5.0.19 they were dropped. A data set's
    stats are the book's finished figures, so a borrowed quality's stat modifier (Inferior: -1 damage) is taken
    back out of the base (`offsetQualityStats`). Every imported modifier gets its own "attr*" key
    (`ImportHelpers.attrKey`): one keyed any other way makes no Active Effect and does nothing; keys OggDude
    has no descriptor for are mapped in `extraModKey`, and `ImportHelpers.descriptor` words the "REMQUAL..." /
    "SUBQUAL..." ones. Importers of one phase run side by side: whatever looks another type up by key needs a later
    phase than it, and a key is only unique within its file.
    A reworked specialization comes under a NEW OggDude key, so it is a new entry: copy-sync's `findReplaced` pairs it with the
    old Items directory copy by `versionKey` (the name without its "(Respec...)" tail) and by which of the two the careers list;
    `replaceCopies` swaps them, sheets are left alone (`awaitsCareers`: specializations imported without Careers, not swapped yet). `Library` works out where new entries go: the folder most of that
    compendium's copies are in, with their default permission),
    A species' abilities (6.0.36) are the field "abilities", taken along with "choices", the wording of its `speciesChoices` (an option is found by its
    ability's NAME); `syncGrantedAbilities` then rewords the ability items they became on the character. A journal page sent without its id is a new
    page: `ImportHelpers.matchJournalPages`.
    `helpers/career-powers.js` (Career Powers, reSpec rules with table rulings: Force careers / specializations list
    powers in tables by NAME (`nameKey` drops "(Respec)" and punctuation), overridden per item by
    `flags.starwarsffg.careerPowers`. A createItem hook puts a free pick (`careerPowerPick`) on the owned career, and on a
    specialization only when it is the first one or the character's first Force source; later ones only discount (Master's
    `always` picks stay free).
    `price()` is what both purchase paths charge, never stacked with Mentor. Deleting or refunding the choice reopens the
    pick. Force Rating 0 + a Force specialization = an effect on that specialization (`careerPowerRating`), suppressed
    beside a Force career),
    `helpers/unique-abilities.js` (`hasAbility(actor, ...names)`: the PCs' unique abilities are ability ITEMS, which
    `talentRanks` does not see; names compare without accents. Under the Talent Automation toggle:)
    `helpers/shared-memories.js` (Shared Memories: a weapon's ordinary `rollOverride` plus `flags.starwarsffg.sharedMemories`,
    `{encounter, override, previous}`; offered from the `updateItem` equip hook in combat and, awaited, before the roll dialog
    in `rollSkill` / `rollItem`; its checks count as the weapon's own (`countsAs`, below), so nothing that adds to Mechanics applies; the card flag of the same name lists the weapons for Spend Results' Despair and is in
    `CARRIED_FLAGS`; swept by the active GM like Ion), `helpers/voice-in-my-head.js` (GM chat-menu entry writing a `postRoll`
    Despair into the stored roll), `helpers/ingenuity.js` (Add Hard Point; `flags.starwarsffg.ingenuity` `{count, maker, name}`)
    and `helpers/working-attachments.js`: attachments that need the added hard points do nothing for another holder.
    **Code that reads what an item's attachments DO must use `workingAttachments(item)`, not `system.itemattachment`**;
    code that edits or counts the list reads the list itself. `game.ffg.hasUniqueAbility` / `game.ffg.Ingenuity` serve the
    Crafting Wizard (Knick Knacks lives there),
    `helpers/characteristic-abilities.js` (house rule: "Agility Special Ability" ... ; ONE pool of uses per characteristic per
    session, rating - 2, in `flags.starwarsffg.characteristicUses`; Brawn's also once per encounter; options marked `once` keep a cap of their own),
    `helpers/pc-forms.js` (unique abilities that stay on, plus turn- and session-start ones) and `helpers/pc-abilities.js` (the
    rest: dialog options, `situation`, `mayAttack`, `spendOptions` "ua-..." automations, Apply Damage rows). Keys are "ua-..." /
    "ca-..." in the Pilot, markers "talent-ua-..." / "talent-ca-...". The table's own modifier abilities (`COMPANION`, the
    faces) are switched through `system.active`, NEVER doubled with a marker. Their rows on the damage reaction card go through
    talent-reactions' `postReactions`; rewriting a stored roll through its `rewriteRoll`. A changed `destinySession.session` makes
    `PcForms._onSession` post a card of OPTIONAL buttons (Nature's Bounty, the missed blood drug) for every character in the
    world, also when a test puts the old id back: never apply a session penalty by itself, the player may have been away,
    `apps/npc-generator.js` (builds a minion group / rival / nemesis in one window over an item
    browser read from compendium indexes, `getIndex({fields})`, never whole documents; World Items
    shadow compendium entries of the same type and name (`shadowKey`) or copied from them; its NPCs keep
    armour OUT of stored soak and defence, unlike imported stat blocks, so it writes the armour's
    real values into the copy's "(inherent)" effect before the create - after it, `ItemFFG#_onCreate`
    rewrites the change list from a stale snapshot. Its Randomize panel: `helpers/npc-randomizer.js` rolls each
    part (species, characteristics, skills, talents, gear, thresholds, name) from `config/ffg-npc-roles.js`, whose
    skills are OggDude names resolved on the active list and whose item tags are the OggDude importer's; a roll replaces
    only entries flagged `rolled`, never the GM's picks. A species is copied with its "(inherent)" effect disabled and its
    "attr*" modifiers dropped, since the window's numbers are final; a minion gets only its abilities, talents and
    silhouette. Name lists the GM changed are in the world setting `npcGeneratorNames`),
    `apps/npc-refit.js` + `helpers/npc-refit.js` (Update NPC Items, a settings menu, `game.ffg.NpcRefit.open()`: gives old NPCs'
    items the modifiers, working qualities and attachments of their current version (World Item first, then compendium) without
    moving a shown number. `planActor` lists changes, `resolve` applies them to a copy, prepares it (`simulate`) and lowers the
    stored bases until `snapshot` reads as before (characteristics, then items, then the rest); a modifier that cannot be made up
    for is dropped. `applyPlan` measures the live actor afterwards and puts it back when it differs; `levelTokens` does the same
    for unlinked tokens with numbers of their own. Its writes pass `ffgNpcRefit` (new options object per write: core stores the
    parent in it), which keeps `ActorFFG#_preUpdate` and `ItemFFG#_onUpdate` out. Undo is the JSON flag `npcRefit`, up to three
    runs. Rows an item already has in any form are never touched),
    `helpers/crit-automation.js` (applies a Critical Injury / Hit's effects when
    the crit item lands on an actor, matched by name; until-healed modifiers live
    as Active Effects on the crit item, everything else it puts on actors carries
    `flags.starwarsffg.critSource`; a crit switched off from the sheet's crit
    list is suppressed through `ActiveEffectFFG#isSuppressed`; turn limits are
    read by the Pilot, the slot claim and the roll dialog),
    `helpers/encounter-recovery.js` (a world counter of encounters: one strain
    recovery per character and one Medicine wound treatment per patient per
    encounter, recorded on the actor when the check is rolled; the end-of-encounter
    card), `helpers/medicine.js` (Medicine on wounds or a Critical Injury, with the
    healer's Surgeon / Physician ranks read from `actor.talentList`; writes to
    other players' characters go through the GM bridge; the "medicine" op also records
    who healed the patient, `flags.starwarsffg.recovery.healedBy`, for
    `helpers/caretaker.js`: the homebrew Caretaker talent's strain-only repeat
    treatments, on a patient anybody healed; what a check was - ordinary, a repeat, refused - is decided when it is rolled and kept for its
    rerolls in `memo.treatment`; and the `caretaker-reroll` "once" marker, which the roll builder turns
    into a card flag and a Reroll Dice button that rerolls up to two positive dice of
    the stored roll and recounts `ffg` from the faces and `addedResults`) and `helpers/range-bands.js`
    (edge-to-edge distance in scene units, per-scene band sizes as a scene flag set
    in Scene Config, the range rings, and the measured difficulty `rollSkill` /
    `rollItem` open weapon attacks at; ship weapons are left alone).
    From the rulebooks (4.0.29): `helpers/attack-modifiers.js` (engaged / prone / Concealed /
    silhouette modifiers on personal attacks, and ship weapon difficulty by silhouette, folded into
    the range check's notice), `helpers/force-points.js` (Use Force Points on roll cards: strain and
    Conflict, no Destiny flip - house rule), `helpers/force-powers.js` (6.0.6: the sheet's Force tab, shown at Force Rating 1+,
    and activating a power's upgrades from its roll card, under the same Force Points toggle. What an upgrade costs and does is
    READ FROM ITS TEXT by `helpers/force-power-text.js`, never from its name, so a rewording in a data set changes the automation.
    Boxes a power covers (`visible === false`) are skipped. The card's record is `flags.starwarsffg.forceActivations`, its pips
    `forcePoints`; every write goes through `ForcePoints.process`, one at a time per card (a second is dropped). Committed upgrades are "talent-fp-..."
    markers holding `flags.starwarsffg.dice`; symbols added to a check are `postRoll`), what the powers DO (6.0.8): `helpers/force-effects.js`
    (the engine: Apply buttons on the card, markers "talent-fx-..." with `flags.starwarsffg.forceFx`, the marker flags listed in its header, `asGM` for
    writes a player may not make), `helpers/force-rules.js` (one function per power, keyed by its name; `commitment` for what committed dice do;
    a power's numbers follow the activated upgrades by NAME, so a renamed upgrade needs a change here), `helpers/force-checks.js` (the checks powers
    are combined with, and made-up attack weapons flagged `forceAttack`) and `helpers/force-talents.js` (talents that touch the Force, Talent
    Automation toggle: tables `JOIN` / `SPENDS` / `CHECKS` / `ROLLS` / `COMMITS`, "tf-..." entries). These import each other in a circle: use nothing
    imported at module scope; `connectRules()` runs at init. A lasting effect either has a lifetime, or `forceSustain` (the marker of the dice that
    hold it), or `forceKeeps` (outlives the power). The Force tab's Active
    Powers list (6.0.9) is `ForceEffects.activeList`, read from the markers (`forceFx.user`), never from a card. Which upgrades repeat: the text, else
    `REPEATS` in force-power-text.js (from the author's design docs); `ForcePowers._spent` binds the GM too. Conjure's picks are counted in the card's
    `applied[].spent`. What hangs on released dice or on a conjured item is taken off by the active GM (`ForceEffects._onDeleted`): never delete it from
    the caller as well, the second delete throws on the GM's client. Qualities added to an item that exists need `createMissingModifierEffects`. Requests through gm-bridge.js run one at a time per actor. `apps/fear-check.js` (fear checks through roll requests;
    penalties are encounter markers swept when the Encounter Recovery counter moves),
    `helpers/hazards.js` (falls, fire/acid/corrosive, suffocation, vacuum, drowning; turn-start ticks
    on the active GM), `helpers/talent-uses.js` (once per session/encounter/round talents, stamped
    by period on `flags.starwarsffg.talentUses`), `apps/vehicle-pilot.js` (the Character Pilot's
    vehicle mode; its Evasive Maneuvers / Stay on Target / Gained the Advantage statuses are read by
    `DiceHelpers.vehicleManeuvers`) and `apps/force-duel.js` (a duel kept on a GM chat card).
    Since 6.0.23: `helpers/talent-text.js` + `helpers/text-talents.js` (talents, traits and gear nothing else automates, read
    from their WORDING: tick boxes, "tt-..." entries, the Place Effect window, Use a Talent on This Roll, Spend Results. It never
    reads a name listed in `config/ffg-automated-talents.js`: AUTOMATING ONE BY NAME MEANS ADDING IT THERE. Dice the character's
    own copy already gives through a modifier are left out by `TextTalents.carried`; `carries` in gear-rules.js and
    traits.js do the same. Keep it so: nothing may add dice a modifier already adds. A bought result's window opens on the
    spender's client and is sent along as `request.placed`), `helpers/talent-upgrades.js` ("tu-...": Improved / Supreme
    versions and talents with rules of their own; its header lists them; `involuntaryStrain` is what any strain a character did
    not choose goes through), `helpers/gear-rules.js` ("gr-...": rule lines of items and attachments, by wording),
    `helpers/traits.js` ("sp-...": species and adversary abilities, by wording), `helpers/substances.js` +
    `config/ffg-substances.js` (poisons and drugs), `helpers/immunities.js` (`immune(actor, "poison" | "breath" | "vacuum" | "water")`),
    `config/ffg-cosmetic-cybernetics.js` (6.0.44: cosmetic cybernetics, by name or OggDude key, which no rule counts: code that counts or targets cybernetics asks `countsAsCybernetic(item)`, never the flag alone; the Crafting Wizard reads `game.ffg.isCosmeticCybernetic`),
    `helpers/scene-conditions.js` (gravity and concealment, scene flag `conditions`), `helpers/crew-actions.js` (crew actions, barrages,
    droid brains, chases, jumps, Tables 7-6 / 7-7; markers "talent-crew-..." on the vehicle), `helpers/ship-defense.js` (defense
    zones), `helpers/opposed-check.js`, `helpers/competitive-check.js` (card flag `contestCard`; each roll carries `contest`)
    and `helpers/attachment-fit.js` (what an attachment is made for, flag `fits`; asks, never refuses).
    Crafted medicines and poisons (6.0.42): an item carries what it does as `flags.starwarsffg.substance` `{kind, spec, extras}`, written by the
    Crafting Wizard (its `scripts/medicine.js`), which `Substances.profile` reads before the item's name; an item of a known kind has only
    `extras` (the improvements and flaws, listed in substances.js' header). Every medicine goes to work through `Substances.administer`, stimpacks
    with extras included. A spec kept in flags has its dotted keys taken apart ("strain.max" becomes nested): flatten before reading. Who a poison or drug does nothing to is `Substances.unaffected(actor, spec)`, never `immune` alone: acid (`affectsAll`) works on droids too, and an antidote on a droid with acid on it (6.0.43). Who is a droid is `Medicine.isDroid`, which also reads the mark
    the Crafting Wizard leaves on the droids it builds (`isOrSoundsDroid`: NPCs by name as well). Stimpacks refuse them in `MedicalItems.refuses`. Uses
    counted by the day are `flags.starwarsffg.dailyUses` (gm-bridge's "daily-use"), and every rest clears them through `MedicalItems.restUpdate`.
    Since 6.0.24: `helpers/spend-panel.js` (the Spend Results list, drawn and answered here for both places it opens in, per user, `spendLayout`: "window" (default, `SpendResultsDialog`) / "card". It only picks:
    options, targets and checks are SpendResults' (who may spend which symbols of a roll is `symbolsFor(user, message)`, an NPC's threat and despair by any
    player included; `canSpend` only says whose roll it is; an option with `by`, the actors whose talent it is, is for their owners, `mayPick`), whose `process` carries a request's `picks` out in order. The report card's flag
    `spendReport` holds the lines; what `_automate` returns as `undo` is what `_revert` takes back, so a new automation that can be
    reversed returns one, and one that opens a window asks `automation.asker`, the spender, through `askChoices`: it runs on the GM's client) and `helpers/conditional-effects.js` (Only Sometimes: effect flags `conditional` / `conditionalWhen`; the
    dice are left out by `ActiveEffectFFG#shouldApplyChange`, so code that reads dice off an effect's CHANGES must ask
    `effect.isConditionalChange(change)`) and `helpers/xp-purchase.js` (what an
    advance costs, buying and refunding it, for the sheet and the creator alike; talents and upgrades inside a tree are bought in item-sheet-ffg.js)
    and `apps/character-creator.js` (works on the REAL actor, no draft; `flags.starwarsffg.creation` holds the step, the free ranks,
    the money given and what was bought. The free ranks are ONE effect flagged `creationRanks`, rebuilt by `_syncRanks`; never edit
    it. Refused while the skill has bought ranks, whose price counts them. `_note` writes only
    the parts it changes: the GM and the player may both have the window open. World Items hide the compendium entry of their name;
    unpriced items are never in the shop; `_completeSpecies` lends an old species copy the compendium's choices.
    Replacing a species waits for the hook `ffgSpeciesRemoved`, called at the end of the deleteItem clean-up in swffg-main.js;
    its steps are `STEPS`, a stored step of the older layout is mapped by `OLD_STEPS`).
    The creator's look is `styles/ffg-neon.css`, where EVERY declaration but the variables is `!important`: that is how the system's
    CSS layer beats the theme and Space Opera UI. A rule added without it does nothing.
    They share `helpers/status-effects.js` (stacking "next check" statuses,
    statuses with a lifetime, and the stacking Upgrade Incoming Attacks statuses
    that `DiceHelpers.getDefenseUpgrades` reads off an attack's targets) and `helpers/combat-turns.js` (whose turn it is,
    slot-aware); the two Destiny Point rules also share
    `helpers/destiny-session.js` (paying from the pool, per-session counts and
    their reset), and every reroll is rebuilt by `dice/reroll.js`. A reroll is a NEW card: every path that
    posts one (chat Reroll / Escalate, Destiny Reroll, Talent Reroll, Caretaker, Overpowered's Free Attack)
    copies the old card's attack and talent flags with `carriedFlags(message)` (`CARRIED_FLAGS`; a reroll takes `rerollFlags`, which adds the old card's id); a new
    card flag that card buttons read belongs in that list unless it is the old card's alone. Their styles
    are in `styles/ffg-tools.css`.
- `templates/` — Handlebars (`.html`) templates for sheets, chat, dialogs.
- `lib/` — **vendored** third-party libs referenced directly by `system.json`
  (slimselect, datatables, jszip, jxon, pure, `@swrpg-online`). Treat as
  read-only; do not edit or "clean up" — Foundry loads these paths verbatim.
- `styles/` — compiled CSS checked in as-is (no SCSS sources in this tree).
- `tools/datamodel-prune-scan.js` — read-only diagnostic (`scanDataModelPruning()`).
- `lang/en.json` — localization. English only (the table's decision, 6.0.23): do not add other languages.
- Document types are listed in `system.json` (`documentTypes`); `template.json` is gone since 6.0.23. A new subtype
  goes there and into the DataModels.

## Editing conventions

**Validate every JS change with acorn before considering it done:**
```bash
npx acorn --ecma2022 --module <file.js> > /dev/null
```
Parsing is necessary but **not sufficient**: an import accidentally placed inside
a header comment still parses, while the class below it extends an undefined
identifier and aborts system init. After structural edits, also confirm every
`class X extends Y` resolves to an import or a local declaration.
A silent exit means it parses. This is the required syntax gate — a single bad
`str_replace` (e.g. deleting a JSDoc comment boundary) has previously produced a
blank character sheet at runtime, which acorn would have caught immediately.

This check also runs automatically as a pre-commit hook (`hooks/pre-commit`,
activated via `git config core.hooksPath hooks`): commits with a JS syntax error
are blocked. Don't rely on it as a substitute for validating your own edits.

Lint (config permitting):
```bash
npx eslint modules
```

- No build step is required to load the system; edited `.js`/`.html`/`.css` are
  used directly. (`package.json` references gulp for SCSS, but no SCSS/gulpfile
  ships in this tree.)
- Match the existing style of the file you're in; prefer small, surgical diffs.

## Gotchas that have bitten this codebase before

- **DataModel schema pruning.** Foundry prunes any `system.*` path not declared
  in the DataModel on the next save. If a value must persist, the schema needs a
  matching `SchemaField`/`ObjectField` declaration. Dynamic maps (attributes,
  skills, currency, talent/upgrade trees) use `ObjectField` precisely so
  arbitrary keys survive. Run `scanDataModelPruning()` on a **copy** of a world
  before trusting a schema change. Sheet-only UI state belongs on the sheet
  instance, not in `system.*`: tree edit mode lived at `system.isEditing`, was
  pruned on every save, and the pencil silently stopped working (fixed in 5.0.5).
- **DataModels were generated, not hand-written**, from a `template.json` that no longer exists. Do not edit
  `datamodels/*.js` without the user's word: a field dropped there is pruned from every world. New stored values go in flags.
- **Active Effects → dice pool.** Modifier math must account for AE modifiers
  (e.g. characteristic-based weapon damage, suppression of gear effects). Changes
  to `ActiveEffectFFG` ripple into damage, dice pools, and derived stats — test
  those paths together.
- **ApplicationV2 everywhere.** There is no V1 path left: sheets extend the
  `apps/` bases, dialogs are `DialogV2`. `ActorSheetFFGV2` / `ItemSheetFFGV2` /
  `AdversarySheetFFGV2` are deprecated empty aliases kept only so existing
  `flags.core.sheetClass` values resolve — do not add behaviour to them.
- **A button inside a roll card needs a page-wide handler.** The weapon card is
  drawn inside core's `.dice-roll[data-action="expandRoll"]`, so a click that no
  listener stops just expands the dice breakdown. A listener bound per button in
  the `renderChatMessageHTML` hook is not reliable there: the hook binds after
  an awaited redraw of the card's dice symbols, and a later redraw of the card
  drops it. Apply Damage / Apply Crit are caught by one capture-phase listener
  per document (`helpers/attack-card-buttons.js`); give any new card button the
  same treatment.
- **No `<h3>` in a chat card that has pictures.** Chat Portrait (installed in the user's worlds)
  takes any `.message-content h3` plus `img` for an item card and moves the first image into the
  heading. Use a styled `div` title instead (see the Encounter Over card, `.ffg-recovery-title`).
- **A ChatMessage's flags keep only plain data.** A class instance in them (a `DicePoolFFG`) is stored
  as `{}`, and a sheet's render context (what the roll dialog gets as `roll.data`) makes creating the
  message throw ("Cannot assign to read only property 'window'"). Store a JSON copy, and references
  (uuids) for documents. (The roll dialog's own pool sending went in 6.0.29; `openSentPool` only serves old cards.)
- **The V2 render pipeline assigns `innerHTML`, which never runs inline
  `<script>` in a template.** Several dialogs used to wire themselves that way;
  wire listeners in JS (or call `executeInlineScripts`) instead.
- **A `DialogV2` button whose callback returns null answers with its own `action`** (`(await callback()) ?? action`), so a
  Cancel button with `callback: () => null` resolves to the string "cancel", which is truthy. Test the answer's type
  (`typeof answer !== "object"`) or compare it with "cancel", never just `if (!answer)`. Only the window's X gives null.
- **`DialogV2` sanitizes `content`.** V14 pushes it through
  `foundry.utils.cleanHTML`, which silently drops anything outside
  `CONST.ALLOWED_HTML_TAGS` — a `<style>` block vanishes without a warning, so
  per-dialog CSS has to ride on the `style` *attribute* (that one survives, via
  the `*` entry in `ALLOWED_HTML_ATTRIBUTES`). Note also that `content` is
  already wrapped in DialogV2's own `<form>`: a `<form>` of your own nested
  inside it is discarded by the HTML parser, taking any class hook on it along.
- **`render` intent is explicit.** V1 re-rendered on every submit; the V2
  pipeline threads a `render` flag through `_onSubmit` → `_updateObject` →
  `document.update`. Anything shown that is computed in `getData` goes stale
  without it. Prefer a targeted DOM update for hot paths (see
  `ActorSheetFFG.computeVitalTrack` / `_paintVitalTrack`, shared with `getData`
  so the two cannot drift).
- **A check that applies its own result goes through `CheckOutcome`** (`dice/check-outcome.js`, 6.0.30), so that a reroll can take
  the result back and apply the new one. Define the kind once in the helper's `register()` (`CheckOutcome.define(type, fn(data, ctx))`), and
  open the dialog with `outcome: {type, data}` (plain data, uuids for documents). Never apply a result in `onRolled`: only what the roll
  COSTS belongs there, or in `ctx.once(key, fn)`. What the function writes is recorded by itself on the card (`flags.starwarsffg.outcome`), forwarded
  gm-bridge ops included; buttons that apply more of a result later wrap it in `CheckOutcome.extend(messageId, fn)`. The undo writes carry the
  option `ffgOutcomeUndo`: a hook that reacts to wounds, Criticals or effects going away must stay out of those. A new
  path that posts a reroll calls `CheckOutcome.replay(original, created)` and gives the new card `rerollFlags(message)` (dice/reroll.js).
  The table's own modules rely on both: the Crafting Helper defines its kinds ("swffg-crafting.*") through `game.ffg.CheckOutcome`, and
  Netrunning, whose results are on the scene (never recorded here), reads `flags.starwarsffg.rerollOf` as the new card lands.
  Since 6.0.45 a card whose symbols are changed where they stand (Bond Invocation, `_rewrite`) has the dialog's own outcome, the part with `symbols`, taken
  back and applied again by the roller's client (`_again`, `ctx.rerolled` and `symbolsKept` true); the talents' parts stay. So a kind must not change its own
  card's symbols after it has returned. A part with `apart` is a button's own (`extend(..., {follows: true})`, a talent check's Apply): taken back alone, its kind then offers the button again. Each chunk of the record says whose it is (`part`, the kind's type); gm-bridge sends it along (`outcomePart`), and
  anything else that writes for a check on another client has to hand it to `CheckOutcome.extend` as well.
- **A condition keeps the longer of two lifetimes** (`applyStatusLocal`: Staggered, Disoriented, Immobilized, Blinded). It then returns the effect that was
  there, WITHOUT the new flags: code that takes off later what it put on checks a flag of its own first (`forceFx`, `substanceHeld`).
  A longer one takes the effect over and drops the old source's flags (`SOURCES`): a new flag by which something finds its condition again belongs there.
  Code that offers conditions to end leaves out `isCounterIcon` effects (the Enhancements module's "Stimpacks used").
- **What the GM's client does for a player reaches the player AFTER the query's answer.** A card the player writes next can be drawn before the new effect
  or item is there; if what it shows goes by that, redraw it from the document's own hook (`ForceEffects._redrawItemCards`).
- **There is one roll dialog at a time.** Every `RollBuilderFFG` has the id "roll-builder", so opening a second one
  takes the first off the screen unrolled, and `displayRollDialog` resolves when the dialog is drawn, not when it is
  rolled. Code that opens several puts `await RollBuilderFFG.whenFree()` between them (fear checks, falls).
- **A chat card several clients answer needs its writes queued.** Reading a flag, changing it and writing the whole of
  it back loses one of two answers that land together (`FearCheck._changeCard`, `ForceDuel._enqueue`).
- **Read a weapon's damage or Critical with `shownStat(stat)`** (helpers/shown-stat.js, also a Handlebars helper), never
  `stat.adjusted || stat.value`: a prepared 0 is a real 0, an unprepared copy's is not (it has no `sources` array).
- **Updating an attack card drops its weapon's summed qualities for a moment.** `rolls[0].data.system.doNotSubmit` (Pierce, Blast,
  damage) is filled in when the card is drawn, about 30 ms after the update. Code that writes to the message and then reads them
  must `await cardDrawn(message)` (helpers/hit-talents.js) in between.
- **Never read `game.*` at module scope.** Modules are imported before `game` is
  populated; a module-level `game.release`/`game.settings` read throws during
  init and takes the whole system down. Evaluate lazily inside a function.
- **Money is `system.currency` (Glass), through `CurrencyManager`** (helpers/currency.js, `game.ffg.CurrencyManager`).
  `system.stats.credits` is still in the model but always 0; code reading it told everybody they had no money.
  `integrations/ripper-system-abstraction.js` points Simple Quest's library at the right place.
- **`system.experience.available` is the BASE value.** Purchases subtract from it
  via Active Effects, so it is not what the XP box shows. Edit mode suspends
  those effects, so reading it there is base too. XP log entries record the
  *effective* value — derive from the newest log entry, not the field.
- **The theme stylesheet outranks `system.json` styles.** V14 loads the styles
  listed in `system.json` inside a CSS layer, while `mandar.css` is appended as a
  plain `<link>`. Unlayered rules beat layered ones whatever their specificity,
  so a rule in `ffg-tools.css` / `swffg-sheet2.css` that has to override the
  theme (the black dice-symbol colours, for instance) needs `!important`.
- **A player's turn starts at the claim, not the slot.** With generic slots,
  `combat.turns[combat.turn]` is whoever rolled that initiative; the unit acting
  is the slot's claimant. Go through `helpers/combat-turns.js` rather than
  `combat.combatant`.
- **Never tell a turn by its index** (`combat.turn`): it moves when somebody joins or leaves above it. Compare `turnKey()`, name a slot with
  `slotKey(turn)` and find it again with `slotIndex(combat, key)`; a slot that replaces a removed unit's carries the old one's name (`slotOf`).
  What happens at the start of a turn asks a `TurnWatch` (made at ready, asked on every client BEFORE checking for the active GM), which also knows
  about the turn a reload fell into, and does its writing inside `atTurnStart(work)`, which runs those one after another (side by side they lose each
  other's wounds); work out whose turn it is before queueing. A turn lifetime ends with the round it was due in even if the turn is never seen (`overdue`, status-effects.js).
- **Deleting a token or actor fires no hook for its effects.** What they held up on others is ended by `ForceEffects._onGone`, and by
  `_outOfTheFight` for an adversary whose actor stays (last token gone, or Defeated). A new effect kept up by somebody else belongs there.
- **V14 `combat.previous` only moves when the turn does.** An update that leaves
  the round and turn alone (a slot claim, any flag) keeps it pointing at the
  turn before, so "`previous.combatantId` differs from the current combatant"
  stays true for the whole turn. To spot a new turn, remember the last one
  yourself (`turnKey()`, as status-effects.js does). Cinematic Cut-ins got this
  wrong; `integrations/cinematic-cut-ins.js` gates its handler and hands it the
  slot's claimant as `combatant` (via a Proxy view of the Combat).
- **Chromium sticks at the end of about 1 in 8 audio buffers** (no loop wrap, no
  `ended`). `helpers/chromium-audio-fix.js` trims those by a frame or two before
  they play; its start-up probe switches it off where the bug is absent.
- **An actor's Modifiers tab applies through Active Effects flagged `flags.starwarsffg.actorModifier`**
  (the row's key), kept in step by `ModifierHelpers.syncActorModifierEffects` from `ActorFFG#_onUpdate`.
  Only "attr*" keys are rows: the SWA adversary importer stored `Soak` and skill-rank entries in the same
  `system.attributes` as a record of figures already in the stat block (about 40 Zyraitix minions carry
  one). Applying them would count them twice.
- **A modifier's Active Effect is found by its "attr*" key alone.** Changing what a modifier does under the same key
  leaves the effect on the old stat (Deflection gave melee defence until 5.0.28): `ItemHelpers.syncAEStatus` now corrects
  the path (`hasStaleTarget`) as well as the value. OggDude imports write a weapon's qualities WITHOUT effects;
  `ItemFFG#_onCreate` adds them as the copy lands (`createMissingModifierEffects`, serialized per item).
- **Someone holding a timed marker may not be in the tracker.** `combatActors()` in status-effects.js therefore adds the
  world's actors and unlinked tokens holding an `expiry` of that combat; sweep turn lifetimes through it.
- **"Antique" in a name does not mean an antique droid.** Use `ANTIQUE` (helpers/ion.js), which leaves out Antique
  Overdrive Emitter and Antique Pilot.
- **In `updateToken`, `tokenDocument.x` / `y` are still the OLD place** (until the move animation ends). Measure from
  `document._source`, as `RangeBands._footprint` does.
- **Money sent between characters** goes through `helpers/send-currency.js` (`SendCurrency.send`): the sender, the active GM (query
  `starwarsffg.sendCurrency`) or, with no GM on, the other player's client moves it. `CurrencyManager.transfer` only works for who owns both.
  An actor sheet's save leaves out a currency box nobody typed in (`ActorSheetFFG#_updateObject`), or it would undo money that just arrived.
- **A vehicle's backup hyperdrive is `flags.starwarsffg.hyperdriveBackup`**: the model has no `stats.hyperdrive.backup`, so
  the box was pruned on every save until 6.0.0.
- **Only sweep statuses, never `actor.effects`.** XP purchases, species and
  talent modifiers are actor-level Active Effects too. Anything that "clears
  effects" must go through `temporaryStatusEffects()` (helpers/status-effects.js).
- **Careers link specializations and signature abilities by compendium UUID.**
  Both lists are `{name, source, id}` maps, copied with the career onto every
  character, and a Delete Existing Compendiums import gives every entry a new id.
  `helpers/career-relink.js` repoints them (the importer runs it afterwards;
  `game.ffg.relinkCareers()` by hand). The purchase dialogs match by name, so a
  list's names have to follow the data set too. Species link their talents the
  same way (`relinkSpecies`), and a species dropped on a character fetches each
  talent through its link; a character's copy keeps its names, since removing
  the species deletes the granted talents by name.
- **The tree purchase dialogs sell the Items directory copy of a name** when
  exactly one exists (`ItemHelpers.worldCopies`), compendium otherwise: that is
  how a GM's in-Foundry tree edit reaches later buyers. An option's `data-id`,
  where it has one, is its list position, not an item id - do not look items
  up by it; `data-source` is the item.
- **V14 stores an ActiveEffect's changes at `_source.system.changes`**, and puts a
  non-enumerable getter `_source.changes` on top that returns the same array with
  no warning, which V16 drops: read `effect._source.system?.changes`.
  Offline LevelDB scans see only `system.changes` as well.
- **An import without Delete Existing updates entries in place, and updates
  merge.** A key the new data lacks would survive, so `addImportItemToCompendium`
  marks every such key deleted (`markRemovedKeys`, helpers/update-operators.js)
  in the maps importers write. A new map field an importer fills belongs in that
  list, or its stale entries pile up. Modifier keys are new on every import and
  effects are named after them, so the update then rebuilds the item's effects
  (`resyncImportedEffects`), passing `ffgImport` so `ItemFFG#_onUpdate` stays out
  of it. Check a change here by importing in place and then clean, and comparing
  the two (data, effects) item by item.
- **Read OggDude XML with `ImportHelpers.stringToXml`**, never a `DOMParser` of your own: the files hold characters XML does not allow,
  and the browser stops reading at the first one, keeping what came before and saying nothing.
- **An export holds several files with one key** (older versions, records an author renamed "REMOVE ..."): a new importer of a
  one-file-per-record type picks its files through `ImportHelpers.onePerKey`.
- **The importers share one cache, `CONFIG.temporary`, keyed by compendium id.** Skills are journal entries in it
  under the same OggDude keys a modifier uses ("VIGIL"), so `findCompendiumEntityByImportId` must only look in
  compendiums of the document type asked for; until 5.0.28 a run with Skills ticked read them as granted items.
- **A weapon's `skill.value` may be a NAME, not a key.** OggDude imports (before 5.0.1) and the weapon
  model's default store "Ranged: Light"; the GOCK list keys it "Ranged-Light". Look a weapon's skill up
  through `skillKeyIn(actor.system.skills, name)` (helpers/skill-keys.js), as `RollProfiles.resolve` and
  `_applySkillDamage` do, never `skills[item.system.skill.value]` directly. Do not "fix" stored values
  in bulk: the item sheets SAVE ON CLOSE, so a dropdown that does not show the stored value overwrites
  it with its first option (that is how weapons ended up on Lore); the weapon sheets' `weaponSkill`
  context keeps the stored value as the selected option for that reason.
- **A localization key must never be the prefix of another.** `lang/en.json` uses flat dotted keys,
  which Foundry expands into nested objects. Adding `SWFFG.Fear.Title` next to the existing
  `SWFFG.Fear` string (or `X.Tick` next to `X.Tick.Breath`) makes the expansion fail, and the WHOLE
  file is dropped silently: every `SWFFG.*` string shows as its raw key. Check new keys against the
  file for prefix clashes before merging them.
- **A quality's `system.rank` may be a STRING.** About one in six imported quality entries store it as
  text ("4"), so summing from 0 printed "Pierce 04" on cards. Convert with `Number()` before adding.
- **`ChatMessage.getSpeaker({actor})` names no token**, and a sheet opened from the Actors directory
  has none, so modules that find a roller by `speaker.token` (attack animations, Chat Portrait) found
  nothing. A roll's speaker comes from `rollSpeaker(actor, token)` (helpers/roll-speaker.js): the
  sheet's token, else the actor's token in view, the selected one first.
- **Legacy `{"-=key": null}` deletions are converted at the door.** V14 logs a deprecation for each (removed
  in V16), but much of the sheet / editor submit code finds deletions by their `-=` key while it builds the
  update, so `ActorFFG` / `ItemBaseFFG` override `updateDocuments` and run `legacyDeletionsToOperators`
  (helpers/update-operators.js) on every update. New code should still use `markDeleted`; the converter only
  covers Actor and Item updates (not flags on other documents, nor a local `mergeObject`).
- **An inventory row's drag data is core's own** (`{type: "Item", uuid}` from `toDragData()`), with `ffgTransfer` beside
  it for our own sheets (`ActorSheetFFG#_transferDragData`). Its old private `type: "Transfer"` was refused by every
  other module's drop target. Never add a `data` field to it: core's `fromDropData` prefers that to the uuid.
- **Foundry's ProseMirror parser edits the live editor.** Its `DOMParser.parse` lifts every `<img>` out of its `<p>`, and
  ProseMirror calls it on the editor's own DOM after each keystroke, spacer images included, so one letter typed into a
  paragraph holding `<br><br>` deleted it. `helpers/prosemirror-typing-fix.js` skips that step on live DOM (`pmViewDesc`).
  Only REAL typing shows such a bug: a dispatched transaction does not go through the DOM. Test editors with key presses.
- **An app that never finishes rendering ignores its tabs, silently.** ApplicationV2 queues `changeTab` until its render is over,
  and the sidebar's first render waits for every tab's. Core's `waitForImages` keeps its callbacks in `img.onload`, so a chat
  message posted while chat images loaded left the sidebar dead until a reload. `helpers/sidebar-freeze-fix.js` fixes that, and
  warns in the console naming any tab that hangs its first render for 30 s. Never await images or the network in a tab's render.
- **Foundry's server loses the first change to an unlinked token stored with `delta: null`** as soon as a second one comes
  (14.371; every client still shows it until a reload). `helpers/token-delta-fix.js` gives such tokens an empty delta. To see
  what is really stored, fetch the scene from the server (`SocketInterface.dispatch("modifyDocument", ... "get")`) or reload.
- **Never edit `lib/`.** It's vendored and shipped; fixes belong in `modules/`,
  not in third-party code.

## Testing

Validation is runtime in Foundry. `tests/` is a live suite that runs inside a world: join a world made for testing
(its id has to contain "test") as GM and run from the console

```js
const { run } = await import("/systems/starwarsffg/tests/index.js");
await run();          // everything, about two minutes
await run("combat");  // the tests whose name contains "combat"
```

`smoke.js` opens every sheet and menu, `rerolls.js` rerolls each kind of check that applies its own result, `play.js` rolls, attacks, crews ships and runs combat, `importers.js` and
`tools.js` take the importers, tours, NPC Generator, Character Creator and Critical Roller from start to end, and
`regressions.js` holds tests for bugs that were fixed: add one there with a fix. A console error fails the test it happens in.
Everything a test makes is deleted after it. It also passes with the table's modules on (about 110; attack animations need JB2A
active, or each roll's error notice fails the test it is in): run it that way after a change modules may notice. Tests must not write a setting that reloads the page (`settings.tools.*`).
Reload the page after editing a module or a test file, since only `index.js` can be re-imported.
V14 returns the documents of one `createEmbeddedDocuments` / `createDocuments` call in no fixed order: match them by name or id.

For schema/data changes, exercise on a **copy** of a world: open a character,
minion, vehicle, and homestead; add a custom skill and a free-form modifier;
save, reload, and confirm nothing blanks out (the checklist in
`modules/datamodels/README.md` is the reference).

## Commits

- Keep commits focused; describe the bug/behavior, not just the file touched.
- Files are normalized to LF via `.gitattributes`; don't fight it.
