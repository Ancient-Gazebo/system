`2.1.x` - Foundry V14 migration (V13 support ended with `5.0.27`)
* This build runs on **Foundry V14** (`compatibility.verified: 14`) while remaining
  compatible with V13 (`minimum: 13`). Version-dependent behaviour is feature-detected
  at runtime rather than branched at build time, so one build serves both.
* Application framework: every window is now native ApplicationV2. The actor, item and
  adversary sheets run on shared `FFGDocumentSheet` / `FFGActorSheet` bases (which bridge
  the existing `getData` / `activateListeners` code), the ~13 settings, importer, editor
  and roller windows on `FFGFormApplication`, and all 36 dialogs on DialogV2. The V1/V2
  sheet split was collapsed - `ActorSheetFFGV2` / `ItemSheetFFGV2` / `AdversarySheetFFGV2`
  remain as deprecated aliases so existing `flags.core.sheetClass` assignments keep working.
* V14 removals and renames handled: ActiveEffect `duration` schema (a malformed core
  duration previously aborted every effect-bearing item create), `TokenDocument#effects`
  and `#overlayEffect`, `ActiveEffect#icon`, numeric change `#mode`, `CHAT_MESSAGE_TYPES`,
  the `renderChatMessage` hook, `rollMode`/`applyRollMode` (now `messageMode`/`applyMode`),
  `mergeObject`'s `performDeletions` option, and bare `randomID` / `mergeObject` /
  `AudioHelper` / `FilePicker` globals.
* Fixes surfaced by the migration:
  * Dice-status durations (Boost/Setback Next Check, per-combat statuses) moved from
    `system.duration` to flags - V14's strict effect model silently stripped the former,
    which would have stopped those statuses being consumed.
  * `ActiveEffectFFG.getStackCount` no longer throws on worlds without the Status Icon
    Counters module (this also affected V13).
  * Templates that wired themselves with an inline `<script>` (crew, currency and language
    settings, initiative) work again - the V2 pipeline assigns innerHTML, which never runs
    inline scripts; the initiative dice-pool inputs are now wired in JS.
  * XP refunds record the effective (sheet-visible) available XP in the log across all five
    refund paths, instead of the base value that Active Effects modify.
  * Manually typed values refresh whatever derives from them (damage track, minion alive
    counts and group-skill ranks); the damage track repaints locally so frequent edits do
    not pay for a full sheet render.
  * Roll-simulation setback dice were being dropped (`setBackDice` vs `setbackDice`).
* Installing as a separate system id offers a one-time import of a duplicated world's
  flags and settings from the original id (`game.ffg.migrateLegacyScope()`).

`6.0.46`
* **A turn stays the same turn when somebody joins or leaves the fight**
  * A turn was told apart by its slot's place in the list, so reinforcements with a higher initiative, or a removed unit above the acting one, began it a
    second time: fire, poison and bleeding hurt twice, the Character Pilot gave the action and the maneuvers back, talents once per turn could be used
    again, and "until the end of the turn" ended at once. It now goes by the slot itself, also when a removed unit's slot is replaced during the turn.
  * Everything that hurts or heals at the start of a turn is counted. Fire 2 and a poison dealing 3 in the same turn came to 3 wounds instead of 5, since
    each added to the figure it had read before the other was written.
  * After the GM reloads, poisons, drugs and Force powers that work at the start of a turn no longer do so a second time in the turn under way.
  * Dice passed on to the next ally follow their slot when it moves. Two results passed on at the same moment no longer lose one.
* **Conditions and powers that never ended**
  * "Until the end of your next turn" ends with the round that turn was due in, also when nobody claimed the slot (an NPC the GM runs without claiming),
    or when whoever it waits for was removed from the fight. It used to stay until the encounter was over.
  * What an adversary keeps up with committed Force dice ends when its token is deleted or it is marked Defeated: a character stayed bound by an
    Inquisitor who was no longer there. Player characters keep their dice committed, since their tokens go from scene to scene.
* A talent check whose Apply button was already used follows symbols added to its card: what it did is taken back, and the button is offered again.
* With no GM online, claiming a slot, putting out a fire and acting in a Force duel say so instead of doing nothing.
* A new actor created by another module with token settings of its own keeps them beside the system's defaults.

`6.0.45`
* **Changing a check's result after the roll changes what it did**
  * A Bond Invocation, According to My Design, the GM's Voice in My Head and every other way of adding symbols to a card that is already rolled now carry
    through to checks that apply their own result: a poison resisted after all is taken back, a fear check or a Medicine check that now succeeds does its
    work, strain recovery gives one strain more. What the old result did is undone and its report is greyed out, as with a reroll; what the check cost is
    not paid again. What a talent added to the check stays, also when it was the GM's client that carried it out for a player.
* **Conditions**
  * Staggered, Immobilized, Disoriented and Blinded keep the longer of two durations. A one-turn stagger no longer ends one that had rounds to go, or one
    that lasts until it is healed or released.
  * A condition put on again no longer keeps parts of its old duration (extra turns, whose turn ends it).
  * The stagger of Force powers (Bind, Disable Droid) was called "Effect", stacked beside a Staggered that was already there and stayed when the power was
    ended. Ending a power also leaves alone a condition the target already had for longer.
  * A condition put on again for longer, by something else, is no longer taken off when the power, poison or injury that first caused it ends.
  * Heal and Endure, the GM's Destiny contest and the Character Pilot's Clear Statuses no longer offer or remove the counter icons of FFG Star Wars
    Enhancements (Stimpacks used, Adversary), which are no conditions.
* **Force powers**
  * Conjure: a player's card offers Improve Conjured Item as soon as the item is there. It showed up only when the card was drawn again.
* **Poisons**
  * Wracking Venom's 2 extra also apply when a poison does strain only.
  * Blooded (Improved) ends the Staggered / Immobilized a poison left, as an antidote does. Neither takes off one that came from something else.
* **Social checks**
  * A talent that uses another skill in place of a social one (Voice of Reason, Under The Gun) keeps the target's opposing skill; the difficulty fell back to
    Average. The "Opposed By" list still changes it.
* **Talents**
  * Toughened (Improved) and Flows Through All Things are no longer used up when there is nothing to recover, and recovery cards name only what was recovered.
  * Bloodlust is announced once when a hit and its Critical Injury both earn it.

`6.0.44`
* Cosmetic cybernetics no longer count toward the cybernetics cap: Balance Tail, Cat Claws, Chameleon Skin, Follicle Control, Geno-Sculpted Body (also called
  Geno-Sculpted Physique), Nighteyes and Tooth Buds.
  * Ion hits and the Force powers that shut down a cybernetic pass them by, and talents and abilities that count cybernetics (More Machine Than Man
    (Improved), Stronger Than Flesh (Supreme), Magical Imbalance) leave them out.
  * With Crafting Wizard 0.5.57 they can be crafted as Named Items, without the two difficulty upgrades and without improvements from the crafting table.
* More Machine Than Man (Improved) was listed twice in the roll window's Talents panel, and ticking both gave twice the boost dice. It is there once now.

`6.0.43`
* Acid works on droids, and on creatures immune to poison, both from the flask button and on a weapon. Other poisons and drugs, Stimulant included, still do
  nothing to them.
  * An antidote works on a droid that has acid on it.
  * An NPC whose name says it is a droid ("Battle Droid 2") counts as one here, without the Droid or Inorganic ability.
* Droids built with the Crafting Wizard, earlier ones included, count as droids everywhere: no poisons or drugs, Mechanics in place of Medicine, and the talents
  and qualities that work on droids. They counted as organic before.
* Stimpacks do nothing for droids: from the healing box, the inventory, the action HUD or a Bio-Support Dispenser. None is used up. Emergency repair patches work
  on them as before, and so does a healing box the sheet calls something other than stimpacks.
* The Executioner and Hermit folios' talents work with Talent Automation, from the Character Pilot, the talent's Use button and the roll window.
  * Marked for Death (Improved): a tick box when the marked target rolls, or a button beforehand. The strain is the character's.
  * Relentless Focus ends Immobilized and Staggered, and keeps both off until the end of the character's next turn.
  * Sudden Death rolls Vigilance and hits the target with an equipped weapon that reaches it. Tokens are moved by hand.
  * Cloaked in the Force commits dice up to the ranks in Stealth. Perception and Vigilance checks at the character get the failures by themselves; a Force power
    has a tick box.
  * Animal Companion: choose who it is in the Character Pilot. Checks to heal it are upgraded, Improved raises the Critical rating of attacks at it, and Supreme
    gives it 2 defense within medium range.
  * Animal Handler: once as a maneuver and, with Improved, once as an incidental each round.
  * Empowered Companion copies what Force powers, talents and abilities do for the character to the companion, also what comes later, until the end of the
    character's next turn.
  * Nature's Fury wounds whoever starts a turn engaged with the character or comes to be, once a round. Needs a running combat.
  * Soothing Tone: the beast ridden or targeted recovers strain, or wounds without a strain threshold.
* No Time to Die follows the wording of the Executioner folio (30 December 2026): an incidental, without a Destiny Point. Characters whose copy still has the old
  text keep the maneuver and the Destiny Point until it is updated.
* Marked for Death (Improved) and Cloaked in the Force are not offered as dice on the character's own checks: they are about somebody else's.

`6.0.42`
* Medicines and poisons made with the Crafting Wizard (0.5.54) work when they are used, the same way as stimpacks and the books' poisons: the resist
  check, wounds, strain, lowered characteristics, a chosen Critical Injury, dice on the next check, and what the crafter's improvements and flaws change.
  * An antidote lets the patient make the check against the poison again, two difficulties lower, and takes the poison's lasting effects off.
  * Sedatives heal one strain less each time, as stimpacks do, until the next night's rest.
* The books' poisons and items made before work as they did.
* Coating a weapon that already had a poison on it mixed the two. The new one now takes the old one's place.

`6.0.41`
* The weapon damage on an open character sheet follows Wookiee Rage at once when wounds are taken or healed. It used to stay at the old number until
  something else redrew the sheet.

`6.0.40`
* **Wookiee Rage** (a Wookiee's "Rages when Wounded", and any ability worded like it) shows on the character again: while wounded, Brawl and Melee
  weapons deal 1 more damage, or 2 with a Critical Injury, on the sheet, on the roll card and in Apply Damage. Without modifiers of its own it was only
  added inside the Apply Damage window, where it was easy to miss. The weapon's damage breakdown names it.
  * An ability named "Wookiee Rage" that also had the rule in its text was counted twice.
  * A "Wookiee Rage (Damaged)" or "(Critical)" ability whose modifiers had been removed, or any other ability with a Skill Damage modifier, could keep
    the bonus from applying.

`6.0.39`
* **Shared Memories** no longer gets what adds to Mechanics checks (Gearhead, Utility Arms). As with Martial Prowess, the attack counts as the weapon's own:
  Mechanics gives its rank only, and what adds to checks with the weapon's skill applies, as do the weapon's own qualities (Accurate). The window that offers the ability says so.
* **Caretaker** can be used on a patient somebody else healed. The second Medicine check was only allowed when the character with Caretaker had made the
  first one. As before, that first check has to have healed something; the window says so when it did not.
* Fixes to Medicine checks:
  * A Caretaker check opened before somebody else treated the patient was refused once it was rolled. It now counts as the second check.
  * A treatment that was refused healed the patient after all when it was rerolled.
  * Rerolling a treatment after its encounter had ended used up the patient's treatment of the next one, and a rerolled Caretaker check could heal wounds
    or be refused.

`6.0.38`
* Players can spend the threat and despair of an NPC's roll. Its card now has the Spend button for them too, and the list behind it offers what threat
  and despair buy; the NPC's advantage and triumph stay the GM's. It is for rolls the GM makes in the open, for an NPC whose token is not friendly.
  * What a character's own talent offers there (Block, Deflect, Rebuke, Twisted Words, Bladeslinger and the like) is only for the player of that
    character, and the GM.
  * Where a spend leaves a weapon or a foe to choose, the player who spent is asked, not the GM.
  * When the NPC had nobody targeted, what lands on "the target" goes to the spending player's own character.
* Without a GM connected, spending from a roll somebody else made is refused before anything is applied. Before, the effect landed and was not paid for.

`6.0.37`
* The stats of a holstered weapon no longer run into each other on the character sheet. The line naming the armour it is in is cut short where it
  does not fit (hover it for the whole name); so is the line under a weapon that is part of an attachment.

`6.0.36`
* Fixes to the OggDude importer:
  * An import with Skills ticked, over compendiums that were already there, gave every skill description one more page with the same text. The page is
    now updated, and the next import with Skills ticked removes the extra ones. Pages you added under other names are kept.
  * A description that starts on the same line as its heading (Burst Transmitter, the Model 57 "Homesteader") lost its first paragraph.
  * **Review Updates compares a species' abilities.** Copies in the Items directory and on characters kept the old names and texts, and nothing said so.
    On a character, the abilities the species gave are updated with it; one renamed or rewritten on the sheet is left alone.

`6.0.35`
* **Use as Weapon** (an item sheet's ⋮ menu) is there for any gear marked Can Be Used As Ammo, not only for gear that was a weapon before. Crafted
  darts, arrows and bullets are made as gear, which has no damage or Critical Rating of its own to give the weapon firing it.

`6.0.34`
* **Ammo can be adjusted**: click the counter under a weapon ("7/8 · 21 total") to set the rounds in it, its Magazine Size, and the quantity, rounds in
  each and total rounds of the ammo loaded. Special ammo shows its rounds on its own row as well, with the same window. Rounds used from a part-used item
  could not be corrected before.
* The counter shows all the rounds carried instead of the spare ones, which did not change until a reload. Its tooltip has both.
* **Rounds in Each**, for special ammo: how many rounds one item holds. Left empty, an item still fills whatever weapon fires it once.

`6.0.33`
* **Reloading uses up ammo**
  * The - on a weapon's row uses a round up as a shot does: out of the weapon and out of the special ammo carried. The + takes that back. A Mixed
    Load has both buttons as well, for the kind picked to fire.
  * Reloading a magazine before it is empty loses the rounds left in it, after a question. So does loading another kind of ammo, unless nothing
    was fired from the magazine. One that ran out on a despair loses the rest too.
  * Weapons loaded one round at a time are only topped up: revolvers, shotguns, pump, lever, bolt and break actions by their name, and anything that
    fires arrows, darts, grenades, missiles or canisters. The sheet option Loading decides otherwise. A Mixed Load is topped up too.
  * The counter names the rounds that are not in the weapon ("7/8 · 16 spare"), so a reload shows. The number behind the loaded ammo included
    those in the weapon.
* **Magazine Size**, a sheet option on every weapon: how many rounds it holds, in place of its Limited Ammo or without one. With Enable Ammo on,
  its maximum is the magazine size. One item of special ammo is one magazine of that size, unless the ammo has Limited Ammo of its own. **Special
  ammo fired from a weapon with Enable Ammo was unlimited before, and is now counted.**
* Two weapons loaded from the same stack no longer count each other's rounds as spare, or reload with them.
* Splitting a stack of special ammo, or giving part of it away, copied the rounds already used to both stacks. Merging a stack that was begun
  into another gave them back.
* **A reload takes a maneuver**
  * In combat, the Reload buttons spend one of the Character Pilot's maneuvers. With none left they offer another for strain, and outside the
    character's turn they need a granted one. Hold Shift to reload without one. Vehicles, characters who are not in the fight and tables with the
    Pilot switched off are not charged. Loading another kind of ammo takes no maneuver.
  * Every reload is a card in chat: what was reloaded, the rounds lost and what it took. Its Undo puts the rounds and the maneuver back,
    as long as the weapon was not used since. A hidden token's reload is whispered to the GM.
* Energy Transfer and gear that recharges a weapon took the maneuver and the strain before they knew whether the weapon could be reloaded. They also
  list weapons that are not empty now, with their rounds. Gear that recharges "as an action" took the action and then did nothing.
* An empty weapon with Enable Ammo asks whether to reload it, like any other.

`6.0.32`
* **Limited Ammo is counted**
  * Every weapon with Limited Ammo shows the rounds left before a reload under its name in the inventory (5/8), with a - and a + to correct
    them by hand and a Reload button. It needs no module. Weapons with Enable Ammo show their own counter there.
  * Each attack takes a round off, the second weapon's and Overpowered's free attack included. An empty weapon cannot be fired: attacking with it
    asks whether to reload it. **This counts for NPCs and vehicles too.**
  * Loading another kind of ammo fills the weapon. It never holds more than is carried.
  * Each extra hit from Linked or Auto-fire uses one more round, of the ammo carried as well. Undoing the spend gives it back, and there is
    no extra hit without a round.
  * Grenades and other things used up at once have no counter: they go by their quantity.
* A round that takes range away does not bring its weapon under Short.

`6.0.31`
* **Weapons show what they are loaded with** (needs FFG Star Wars Enhancements' Special Ammo)
  * A weapon's damage, range and Critical rating in the inventory, and the qualities in its details, are those of the ammo in it.
    The popup on a number lists what makes it up. Characters, NPCs and vehicle weapons alike, and the Action HUD's cards.
    A weapon sent to chat reads the same, and names its ammo.
  * The eye next to the loaded ammo shows the weapon's stats before ammo, and back.
* **Attacks with ammo**
  * Skill Damage counted twice when the round was a weapon rolled with the same skill (a missile and its tube). So did a quality
    that changes damage or the Critical rating when both had it (Superior).
  * The round's Auto-fire, Prepare, Slow-Firing, Stun Setting, Cumbersome and Unwieldy work for the weapon that fires it. The roll dialog
    follows when other ammo is picked.
  * A round's Range and Skill Damage modifiers count, and so do the skill dice of a missile or grenade that is only carried. Skill dice on a
    ranked quality count once per rank.
  * Attack Boosts go on top of the round's Critical rating.
  * Talents that hit back with a weapon use the round in it.
* A Critical rating modifier set directly on a weapon was ignored.
* Changing the skill or ammo in the roll dialog no longer loses Poor Recoil's setback on a declared Auto-fire, or adds the difficulty a
  ship's free Auto-fire does not have.

`6.0.30`
* **Trading and stacks**
  * Trading an item could make copies when the stack had shrunk before the other player accepted.
  * The trade list shows players only the characters they are allowed to see.
* **Rerolls apply their own result**
  * Rerolling a check that applies its own result (fear, falls and other hazards, strain recovery, Medicine, repairs, Ion, poison,
    crew actions, talents...) takes back what the first roll did and applies what the new one says. The old result's card is greyed out.
  * What the check cost to make is not paid again. It works for every way to reroll: the chat menu, Destiny Reroll, talents and Caretaker.
  * Modules can use it too: the Crafting Helper (0.5.48) and Netrunning (0.2.1) checks follow a reroll.
* **Combat and rolls**
  * "Return Fire!" no longer uses up its button when you cancel the weapon choice.
  * Improved Negative Reinforcement doubles on a Triumph, as written, and its card says so.
  * Survivor's Instincts no longer takes a Destiny Point when there is no Critical table to roll on.
  * A rerolled attack from a ship keeps its gunner. Crew roles with a hyphen in their name work.
  * The pilot's check names the piloting skill the pilot really rolls.
  * An empty initiative field is refused instead of giving a broken initiative.
* **Flechette ammo** (needs FFG Star Wars Enhancements' Special Ammo)
  * Flechette is a new ammo type, for the FC1 Flechette Launcher and its like. A launcher that takes only flechettes has no standard rounds.
  * An Anti-Vehicle round now makes the attack that fires it Anti-Vehicle. The option on the launcher is not needed for it.
  * New Sheet Option on weapons and their ammo, Setback Against Small Targets: setback dice against silhouette 1 or smaller.
  * The roll dialog says when the loaded round does not suit the target, with a button that switches to one that does.
  * The notice of what items add to a check follows a change of target or ammo while the dialog is open.
* **Destiny tracker**: flips by several players at once are all counted.
* **Sheets**
  * Editing one of two qualities with the same name no longer changes both.
  * Several crashes in the attachment and quality editors are fixed, and so is the sorting of talents and Force power upgrades.
  * Clicking twice for a window that is still opening, or closing Add Tag / Add Source at once, no longer causes an error.
  * Removing Force powers asks first.
  * Secret text in biographies, notes and descriptions is hidden from players who only watch the character, and shown to its owner everywhere.
  * Rival, minion and adversary biographies show links and dice symbols instead of their codes.
  * Weapons with a world's own skill show its name.
* **Importers**
  * **An OggDude import lost everything after a stray control character in a file**, without a word: the full reSpecialized data sets
    have one in Gear.xml, which cost 127 of 584 gear items. Import your data set's gear again to get them.
  * A file that is damaged in another way is reported.
  * When a data set holds several versions of the same entry, the current one is imported: Balosars and Melittos no longer turn into
    "REMOVE Balosars" and "REMOVE Melittos", and Review Updates no longer counts the old versions as changes.
  * The adversaries importer reads the file from its own window when another importer is open, and no longer drops talents without ranks.
* The Critical Roller and the Group Manager have their intended layout again.
* Many tooltips, messages and window titles that were always in English can be translated.
* `tests/` holds a test suite that runs inside a test world.

`6.0.29`
* **Roll dialog**
  * Fixed Results is back above the dice, where it was before 6.0.24.
  * The Options section is gone: roll sound, flavor text and sending the pool to a player. A Roll Request still asks a
    player for a skill check with their own character. Pools already sent can still be rolled from their chat cards. Sounds
    remembered on weapons no longer play.
  * The two settings for players' roll audio went with it.

`6.0.28`
* **Integrated Holsters**
  * A drawn (equipped) weapon counts toward encumbrance again until it is put back. It keeps its holster, and its row says where it was drawn from.
  * Burly counts for what fits: a weapon it brings down to 3 can be holstered.
  * Weapons marked as not carried were missing from the list without a word. They are listed now, and holstering one picks it up.

`6.0.27`
* **Integrated Holsters**: pick which weapons are in an armor's holsters, and their encumbrance no longer counts while that armor
  is worn. Click "Holsters: 0 of 2" under the armor's name on the character sheet (or the gun button on the attachment in the
  armor's own sheet). Only carried weapons of encumbrance 3 or lower fit, each installed holster option adds one more, and every
  suit remembers its own weapons. A holstered weapon says so under its name.
* The rest of the attachment works too: +4 encumbrance threshold while worn, +4 to the armor's own encumbrance (neither is added when the
  attachment has a modifier for it already), Quick Draw from its option, and a tick box with the setback on Perception checks to find
  the weapons, shown to the GM and the wearer's player.
  **If you had already raised an armor's Encumbrance by 4 for its holsters, lower it again**, or it counts twice.

`6.0.26`
* **Spend opens a window again**, now with everything the list in the roll card has: pick several results, see what is left, swap what
  a pick is paid with, and Apply them together. Below the options it lists what was already bought from the roll, with an
  **Undo** on each line that can be taken back. The list under the card is still there: Configure Settings, Spend Results In.
* The neon roll card is gone, and its setting with it.

`6.0.25`
* **Character Creator** laid out anew: nine steps along the top (background, obligation and motivations are new), species and careers
  as cards to choose from with their numbers and skills on them, and the character as it stands on the right.
* **The roll card with the dice pictures is the default again.** The neon one: Configure Settings, Roll Card Look.
* **Spending in the roll card** has everything the window had: the Combat and General tables, the same groups, full descriptions,
  limits and who a result lands on.

`6.0.24`
* **Spend results in the roll card**: Spend opens a list under the card instead of a window. Options are grouped by price;
  pick as many as the roll pays for, choose who they land on, and apply them together. A triumph is only used where advantage
  falls short, and a click on a price pays with the other symbol. The old window is still there: Configure Settings, Spend Results In.
* **Undo** on the card that says what was bought: strain, dice passed on, statuses, extra maneuvers, extra hits and everything the
  table describes itself. What has been used since stays, and so do Critical Injuries, Sunder and changes to the roll.
* **Only Sometimes** on a modifier (the question mark on its row, or the effect's own window), with the reason: its dice are no
  longer added to every check, the roll dialog's Talents panel offers them as a tick box. An import into the same compendium keeps it.
* **Neon roll card**: each die shows its face, and one line below shows every symbol of the roll with the cancelled ones greyed
  out, whatever was added afterwards included. The pictures are still there: Configure Settings, Roll Card Look.
* **Roll dialog**: the success chance is a ring, with the average advantage and the chance of a triumph or a despair beside it, and
  the dice are compact tiles with a minus button each.
* **Character Creator**: Create Character in the Actors directory, and a button on characters without species, career and
  specialization. One window for concept, species, career, first specialization, free skill ranks, XP, a gear shop and a last
  check, with the character as it stands beside it. It works on the real character: nothing to save, everything can be refunded
  or given back, and a GM can open the same character and follow along. Starting money, highest characteristic and skill rank,
  rarity, restricted gear and Obligation / Duty / Morality are in Configure Settings, Table Tools. Species from older Items
  directory copies get the choices (a Human's two skills) the compendium's version has.
* **Review Updates** no longer ticks three kinds of changes for you: modifiers your copy already has through a quality you added by
  hand (a Balanced Hilt with Accurate installed would have counted it twice), an entry that has become a different one (A Higher
  Calling and The High and Mighty), and copies with a name and a description of their own. Each says why.
* Review Updates left an attachment's old modifier beside the new one (Strength Enhancing System: Brawn +1 twice), and both counted
  once it was fitted. It replaces them now, and lists the copies that already have one twice.

`6.0.23`
* **Talents read from their text**: talents, species traits and gear that had no automation now get what their wording says:
  a tick box in the roll dialog's Talents panel, an entry in the Character Pilot (and the bolt on the talent's row) with the
  right skill, difficulty and price, a **Place Effect** window for what they do to somebody, options in Spend Results and
  **Use a Talent on This Roll** in a roll's menu. New talents of a data set come along by themselves. Dice a talent, trait or item already
  gives through a modifier are never added a second time.
* About 60 talents with rules of their own, among them the Improved and Supreme versions that did nothing: Assassinate, Body
  Guard, Calming Aura, Confidence, Hunter, Low Blow, Machine Mender, Nobody's Fool, Rebuke, Brace, Grapple, Resolve, Ride Down, Drive By ...
* **Opposed checks**: with one creature targeted, the roll dialog has an Opposed By select; social skills start opposed.
  Roll requests can be opposed too, and **competitive**: one card gathers everybody's results and names the winner.
* **Poisons and drugs** from the flask button on a gear row: give them to somebody or coat a weapon. The victim rolls to
  resist, what goes on for rounds ticks by itself, and drugs leave their after-effects. The talents about them count.
* **Ship crews**: Plot Course, Copilot, Jamming, Boost Shields, Manual Repairs, Fire Discipline, Scan, Slice, Spoof Missiles, the three
  barrages, droid brains, chases and jumps in the Vehicle Pilot, and the vehicle tables in Spend Results.
* A **ship's defense zones** now add their setback dice; from silhouette 5 the roll dialog lets the zone be picked.
* **Gear rules** that were only text: powered armor, self-repair, pain editors, claws, tractor beams, damping emitters, ion and
  blast protection, countermeasures, targeting computers and more, in Apply Damage, the Pilot, the roll dialog and Spend Results.
* **Species and adversary abilities**: leaders' boosts for those near them, halved damage, Regeneration, Terrifying, stings that
  poison, extra maneuvers, gliding and wall crawling.
* Hazards: gravity, mist and darkness for a whole scene, and immunities (droids and Antiques do not breathe or get poisoned).
* Carrying over the threshold by the Brawn rating costs the free maneuver, and Vicious counts right on every Critical.
* Attachments know what they fit on: installing one on the wrong item asks first.
* OggDude imports bring the limits of attachments, droid brains, and species' encumbrance and cybernetics. A motivation of a category
  the system does not list no longer stops the ones after it from being imported.
* Weapons with **Stun Damage (Droid Only)** deal strain to droids and wounds to everybody else.
* The Place Effect window of a bought result opens for whoever spends it, not on the GM's screen. Unticking a talent takes its
  failures and Force dice out of the pool again.
* English only: the other translations, which had fallen years behind, are gone. Formats Foundry V16 drops (template.json,
  numeric effect modes, legacy roll modes) are no longer used.

`6.0.22`
* Installed options of an underbarrel weapon (Limited Ammo, Remove Setback, Damage) also count when the attachment was
  imported a while ago.

`6.0.21`
* Review Updates also protects qualities you added to an attachment (Cortosis, Stun 2) and option names you wrote over
  "Unique Mod 1": those parts are left as they are unless you click them, and the row says why.
* Attachment options that take something away work that way: "Prepare -1", "Cumbersome -1" and "Inaccurate -1" were imported
  as +1, and a Cumbersome -2 (Weapon Harness, Tripod Mount) did not lower the penalty.

`6.0.20`
* New house rule: **at most four boost dice on a check** (Configure Settings → Table Tools). Extra ones are left out as the check
  is rolled, and the roll dialog says how many. Talents and abilities that work once per encounter or once per session go over
  the cap, Dead-Eye's third aim makes it five, and a tick box in the dialog lifts it when the table says so.
* **Underbarrel weapons**: an attachment can carry a weapon of its own. Fit an Under-Barrel Grenade Launcher, a Bayonet, a
  Wrist Blade or any other of the books' to a weapon or armor and the character gets that weapon too, with its own ammo, attack and
  qualities. It is worn, put away and removed with the item it is part of.
  * To make your own, drop any weapon on the **Built-In Weapon** box in an attachment's Configuration tab.
  * For attachments fitted earlier, the crosshairs button beside the attachment adds the weapon, or takes over one made by hand.
* **Heavy Stance** (new wording) is a maneuver in the Character Pilot: 2 strain, an advantage on combat checks (two from the
  next round on), and qualities and Critical Injuries against the character cost 1 more advantage. Moving asks to end it first.
* **Martial Prowess** (new wording): the check counts as the original one, so it keeps the dice of Melee or Ranged and gets
  nothing from what helps Athletics or Coordination.
* Action HUD: **Move / Resize** and **Reset** buttons over the cards or the action menu, for players too, and a Reset Action HUD button in Configure
  Settings for a HUD that has gone off the screen.
* Action HUD, Datapad theme: the party cards **stay in a row wherever they are moved** (they used to fall into a column), and the cards and the action menu
  can be **resized** by dragging a corner in the layout editor. The editor starts from where the row stands, a row saved on a larger screen is pushed
  back into view, and Reset puts the size back as well.
* An item that puts a status on the next check, such as a crafted tool's Lost in Thought flaw, now says so by name in the
  roll dialog and in the chat.
* Long talent names in trees are no longer cut off.
* Attachments from an OggDude import work better: modifiers that did nothing now apply (Defensive and Deflection, encumbrance,
  strain and vehicle armor among them), and two options alike both count.
* Review Updates no longer takes your own changes away so easily: when a ticked copy would lose working modifiers, or has
  a name of its own, those parts are left as they are unless you click them, and the row says why.

`6.0.19`
* New talents automated: the **Swashbuckler** beta's.
  * **Versatile Fighter**: with a second weapon of another skill chosen in the roll dialog, a tick box pays 2 strain to skip
    the +2 difficulty and roll with the primary weapon's skill. **(Improved)**: Apply Damage allows each hit on another target.
  * **Bladeslinger**: an attack on the character offers a hit back in Spend Results for 3 threat or a despair, hit or miss: a
    Ranged (Light) weapon against a melee attacker, a melee weapon on an engaged foe after a ranged attack.
    **(Improved)**: a choice in the Dodge window (a Destiny Point, once per encounter) that opposes a melee attack with Ranged
    (Light). If it misses, a button in the chat disarms the attacker and hits them.
  * **Devil May Care**: a tick box in the roll dialog. The advantage is added only when the check succeeds.
  * **Expect The Unexpected!**: a maneuver in the Character Pilot; Apply on its card staggers the foe.
  * **Parting Shot**: offered in the chat when the character's token leaves an engaged foe in combat, and in the Pilot.
  * **Thrill of Victory**: offered in the chat when Apply Damage defeats a foe, and in the Pilot.
* More talents and abilities automated, each where it comes up:
  * After a foe goes down or takes a Critical Injury: **Bloodlust**'s boost dice are added by themselves, and buttons in the chat
    offer **Army of One** (opens the extra attack, costs no action) and **No Witnesses** (a foe going down only).
  * Moving a token up to a foe in combat applies **Danger Close** and **Danger Close (Improved)**. **Duelist's Training** counts who
    the character is engaged with. **From the Shadows** adds a tick box to the initiative dialog, on a character whose own copy of
    the talent gives boost dice for an ambush.
  * In the roll dialog on social checks: **Congenial**, **Greased Palms** (takes the Glass and the maneuver) and **...They Can't
    Refuse**. **Loom** adds its advantage when an engaged ally's check succeeds. A Charm or Negotiation check at somebody with
    Congenial asks them first, in the window Dodge uses.
  * In Spend Results: **No Escape**, for 2 advantage on the character's Coercion or 2 threat on a foe's Discipline check.
  * In the Character Pilot: **Defensive Stance**, **Nexus Search** and **Bad Info**, whose despair is a button on the target's later
    rolls. Also **Optical Camo** (its 4 setback and boost dice, and 3 strain per Move) and **Blink Dash** (the strain, and
    Knockdown on the next Brawl or Melee attack after moving into an enemy).
  * **Wookiee Rage** follows the character's wounds and Critical Injuries: the "Wookie Rage (Damaged)" and "(Critical)" abilities
    switch on and off by themselves, also for wounds from before this version once the GM logs in.
  * **Additional Arms**: the second maneuver costs 1 strain less per arm, so nothing with "Additional Arms x2". It counts in the
    Character Pilot, the action HUD and the roll dialog's Aim row.
  * A character hidden by **No Witnesses** gets a No Longer Undetected button in the Character Pilot while it lasts.
* **Species choices**: a species imported from this version on asks for what it leaves to the player as it lands on a
  character: a free rank in one of two skills, ranks in non-career skills (once the character has a career), one of two
  talents, a subspecies. The species' sheet (Talents tab) has a button to change an answer. Natural weapons (Claws, Tusks,
  a Bellow) come and go with the species. Species already on a character stay as they are. The species have to be
  imported again for this.
* **Massive**: attacks against such a ship need that much more advantage for a Critical Hit. The importer fills it in; on a
  vehicle it is in the Sheet Options.
* **Stun Setting**: a tick box in the roll dialog adds Stun Damage and warns past short range. The weapon stays on it until
  it is switched back.
* **Slow-Firing** and **Prepare** are counted in combat. The roll dialog says where a weapon stands, and the Roll button asks
  before one fires too early. A weapon is prepared from the Character Pilot, the action HUD or that question.
* **Guided**: once activated on a miss, a card at the end of the round has a button for the follow-up attack.
* **Bacta tanks, oil baths and a week of rest**: Bacta or a Week of Rest, in the window of the wounds box's Rest button. It
  counts the wounds from the hours, Bacta Specialist included, and rolls Resilience against Critical Injuries.
* **Vehicle collisions**: a Collision button in the Vehicle Pilot, and Ram with another vehicle as the target. Each vehicle
  takes one Critical Hit, less 10 (minor) or 5 (major) for each point of defense in the zone that is hit. A despair on a
  Piloting check offers one in Spend Results.
* More talents automated:
  * Apply Damage: **Anatomy Lessons**, **Barrage**, **Dead to Rights** (and Improved), **Deadly Accuracy**, **Deathblow** and
    **Prime Positions** (in cover).
  * The roll dialog: **Clanker Killer**, **Crippling Blow** and **Exhaust Port**.
  * The Character Pilot: **Center of Being** (all ranks), **Clanker Killer (Improved)**, **Coordinated Assault**, **Fine Tuning
    (Improved)**, **Solid Repairs (Improved)** and **Quick Draw** (and Improved), which makes Draw / Holster free. Clanker
    Killer works on anything the system knows as a droid, and on NPCs with "droid" or "Antique" in their name.
  * Spend Results: **Debilitating Shot**, **Overwhelm Defenses** and **Spare Clip** (a despair cannot empty the weapon).
  * By themselves: **Conditioned** (and Improved), **Defensive Driving**, **Dodge (Improved)**, **Fine Tuning** and **Solid
    Repairs** on Damage Control, and **Reinforced Frame** on a Signature Vehicle.
  * **Encouraging Words**: a button on an ally's failed check. Improved and Supreme (in Talent Reroll) follow the next check.
* Fixed: Angle Deflector Shields made the change of an effect permanent, such as a Critical Hit's lost defense.
* Fixed: the second weapon of a Two-Weapon attack ignored what the target does to the cost of a Critical Injury.
* Fixed: importing species gave some of them the dice of the first of several choices.
* Talents that ask for one foe or ally (Deflect (Improved), Savage Response, Body Guard) no longer refuse a pick because the
  suggested one was still ticked.
* **Block (Improved)** and **Deflect (Improved)**: the hit back is offered in Spend Results when the attack misses too. A deflected
  miss deals the weapon's base damage.
* **Unwieldy** now works as Cumbersome does, for Agility: each point short adds a difficulty die, for the second weapon of a
  Two-Weapon attack too, and the roll dialog says so. Burly does not lower it.
* **Stimpack Specialization** and **Repair Patch Specialization** add their extra wounds. When somebody else would heal more than
  the character alone (in a fight an ally engaged with them, otherwise any player character), the use asks who applies it.
* **Jump Up**: Stand Up in the Character Pilot and the action HUD costs no maneuver, once per round on the character's own turn.
  The talent's Use button stands the character up as well.
* Fixed: **Unarmed Block (Improved)** was never offered, since it was looked for under its old name, Unarmed Parry (Improved).
  Both names work now, and spending it takes the attacker's weapon out of their hands (never a Brawl weapon).
* Fixed: an NPC token could lose its first wounds (or any other first change) at the next reload. Foundry's server drops the
  first change to a new unlinked token when a second one follows. Tokens already on a map are covered once the GM opens
  their scene; wounds already lost do not come back.

`6.0.18`
* **Burly** now lowers the encumbrance of every weapon the character carries, equipped or not. Before, only equipped weapons counted for less. Each weapon still counts for at least 1, and a weapon left behind (not carried) weighs nothing, as before.

`6.0.17`
* New talent automated: **Burly**. Each rank lowers the Cumbersome and encumbrance of a wielded weapon by 1, to a minimum of 1. Cumbersome adds that much less difficulty, for the second weapon of a Two-Weapon attack as well, and the roll dialog says so. An equipped weapon counts for less in the character's carried encumbrance; one that is only carried keeps its full weight. The weapon's own numbers do not change.
* **Mixed Load** for Special Ammo (needs FFG Star Wars Enhancements 3.1.6). With the new box ticked on a weapon's sheet, it holds different kinds of ammo at once, such as three frag and two stun grenades, together no more than its Limited Ammo. A weapon without Limited Ammo holds everything carried of the kinds ticked.
  * The Load button (on the weapon's sheet, under the weapon on the character sheet and in the roll dialog) sets how many of each go in. Dropping ammo on the weapon opens the same window.
  * The Ammo dropdown then offers what is in the weapon, with the shots left. Each shot leaves the weapon and the inventory as it is fired.
  * An empty weapon has to be reloaded. The Reload button puts the same mix in again, as far as there is ammo for it.

`6.0.16`
* New talent automated: **Don't Shoot The Messenger** (Propagandist, reSpecialized .64). When damage is applied to a character with it, the reaction card offers to add a despair to the attack for 3 strain, once per encounter. The failure a despair normally brings is left out. It is offered on a hit that was fully soaked as well.
* **Fog of War** gives cover to allies within medium range for the first Force point, then long and extreme range. Before, it started at engaged.
* **Fire Control** now costs a maneuver. The pilot pays with one of the vessel's maneuvers; anybody else aboard who has a turn of their own pays with theirs. Before, it cost nothing. It cannot be used twice while it lasts.
* **There Is Only The Force**: its message now says that the triumph is only for a combined Force check.

`6.0.15`
* **Martial Prowess** no longer gets the boost dice of Stalker or Physical Training. Ticking it in the roll dialog still uses Athletics or Coordination, and boost dice from anything else stay. The option says how many dice are left out.
* **Martial Prowess** works with Two-Weapon Combat: it is used on both weapons, and its 2 strain is paid for each of them (4 in all). A weapon in a Custom Arsenal costs nothing, and a weapon the talent does nothing for (Brawl) is not charged. Before, picking a second weapon after ticking it dropped the skill swap but still charged the strain. Ticking "keep for this weapon" along with it no longer saves the swapped skill on the weapon, which made it free from then on.
* **Brawn Special Ability** can be used once per encounter. The number of uses per session has not changed. Once used, its option in the roll dialog is marked as used until the encounter ends; the GM can still tick it. The limit needs Talent Use Tracking, which is on unless it was switched off.

`6.0.14`
* Stylish Action HUD: the action menu follows how a character's sheet is organized. Attacks, equipment, gear and talents are listed in the order they were dragged into on the sheet, and tabs made there show up as headings in the menu, in the same order. The Use list of talents is grouped the same way, with unique abilities after the talents.

`6.0.13`
* Fixed: with the Datapad theme, the Stylish Action HUD's menu could sit on top of the last party card instead of above the row. In some worlds the HUD has an old default position stored, which was taken for one somebody had chosen.

`6.0.12`
* Fixed: Stylish Action HUD cards showed only a name and picture in a world where the HUD was switched on before the system supported it. The missing wounds, strain, soak and defence are filled in the next time a GM loads the world. A list you empty yourself later is left alone.
* The Datapad cards stay in one row with six or more characters. They get narrower first, then the row shrinks a little; the narrowest cards leave out the words Wounds and Strain. Only a real crowd makes a second row.
* Fixed: the card row could stay behind the sidebar when it opened slowly.
* Fixed: in a new round, the strip under the action menu showed the action and maneuvers of a character who had yet to act as used.
* A card width set in the HUD's own settings now works with the Datapad theme.

`6.0.11`
* New: the system works with the Stylish Action HUD module (not included). With the module off, nothing changes.
  * Party cards show wounds, strain, soak, defence and statuses with their stacks. A ship's card shows hull trauma, system strain and armour. Wounds and strain can go past the threshold. Their bars start full and run down as wounds and strain are taken; the figures still count up.
  * The action menu has Attacks, Skills (with each skill's dice), Maneuvers, Talents, Force, Gear (stimpacks, recovering strain, equipping) and, for turns, Turn. Everything goes through the same steps as the sheet and the Character Pilot, so attacks open the usual roll dialog and maneuvers are counted.
  * In combat, the card of whoever claimed the slot lights up, and a strip under the menu shows the action and maneuvers left with Claim Slot or End Turn.
  * New HUD theme: Datapad. Pick it in the module's settings, or with the button in Playing Tonight. Its cards stand in a row above the hotbar, clear of the players list and the destiny points, and the action menu stands above them. Moving the HUD yourself in the module still wins, and a Reset button in its layout editor puts it back.
* New: Playing Tonight (the button under the Group Manager's on the destiny tracker, and Configure Settings, GM only, needs Stylish Action HUD). A switch per character puts their card on or off everybody's HUD, for players who are away. Connected Players shows only the characters of who is online. A hidden card keeps its place and looks.
  * The first time, homesteads and ships the module added by itself are taken off the HUD.

`6.0.10`
* New: you can aim from the attack dialog. The Aim row takes up to two aims, or three with Dead-Eye on Ranged (Light) and Ranged (Heavy) attacks, and shows what each costs. Aims already made on the Character Pilot count towards the limit. Nothing is spent until the attack is rolled.
  * In combat, on the character's turn, the aims use the turn's maneuvers: the free one and granted ones first, then strain for the second. Dead-Eye's third aim may go past the maneuver limit for another maneuver's strain. Adversaries without strain take wounds.
  * Untick Pay the Strain to aim for nothing and past the maneuver limit.
  * Called Shot uses the same aims, so it now takes a maneuver as well. A third aim (Dead-Eye) removes its last setback die.
  * Low Blow and One Shot, One Kill count aims made in the dialog.
* Characters with Additional Limbs (Besalisk, Harch, Quermian, Xexto) have their second free maneuver on the Character Pilot.
* New: Block and Deflect are asked for on each hit. When Apply Damage opens, the player of the character that was hit sees the damage, what lands with and without the talent, and what it costs, and their answer is filled into the window. Nothing is paid until the damage is applied, which can be done without waiting. For NPCs, and characters whose player is away, the window has a Use Block / Use Deflect button that fills in the right reduction. Can be switched off under Table Tools (Ask for Block, Deflect and Other Reactions on Each Hit).
* The same window asks about the other talents used once an attack hits:
  * Heroic Resilience and Stronger Than Flesh (Supreme), which used to be tick boxes only the person applying the damage saw; for a vehicle, Hold Together and the new Barrel Roll (3 system strain take the pilot's Piloting ranks off one hit, off every hit with Improved; Supreme sends an Auto-fire, Blast or Guided hit at another vehicle from Spend Results).
  * Body Guard (Improved) and Lead From the Back: somebody else takes the hit. Apply Damage moves to them, they are asked for their own talents, and Apply Crit follows. With several hits, Body Guard (Improved) takes one of them.
  * Unyielding and Hit The Deck: the cost is paid and the move announced; the token is moved by hand. Hit The Deck is also asked for by Apply Blast, which leaves out whoever gets out of the blast (Improved: allies nearby too), also when they got out as the attack hit. Both are in the Character Pilot as well.
* Block (Improved) and Deflect (Improved): an attack that hits the character and rolls a despair or three threat (two with Supreme) offers the hit back in Spend Results. Block uses a melee weapon or bare hands, Deflect sends the shot at a foe within medium range.
* The Dodge window also asks about Baleful Gaze, Strong Roots, Fade Away and Test of Mettle, and asks allies nearby about Personal Body Guard. After an attack that misses a character using Fade Away, nobody may attack them until their next turn.
* Fixed: the Critical that The Harder They Fall opens by itself could leave out the weapon's Vicious on a slow computer.
* The Dodge window offers Unnatural Reflexes only against attackers within long range, as the talent says.

`6.0.9`
* Signature abilities can be used from their card on the Talents tab, or from the Character Pilot on your turn. Use asks for the skill when there is a choice, opens the check with the right difficulty, boost and setback, and once it is rolled spends the Destiny Points and counts the use. The card shows how many uses are left this session; a GM can right-click it for Give a Use Back.
* The chat card of a used ability has its base text and every learned upgrade as chips to open, and buttons for its effects (part of Talent Automation). Applied effects can be ended from the card, and otherwise last as long as the ability says.
  * Effects on checks: difficulty, upgrades, boost and setback for the user, allies or foes, or a tick box in the roll dialog where the table has to decide whether it applies (Calling In A Favor, On the Hunt, Prophecy, My City...).
  * Changing dice already rolled: Unmatched Calibration, Fortune, Destiny and Tradecraft pick the dice from the card and post the changed check. Adjacent faces are left to the table.
  * Damage and Criticals: The Bigger They Are ignores soak, Unmatched Protection halves hits, Peerless Interception adds to Parry and Reflect, Finish the Job adds damage, The Harder They Fall opens the Critical roller by itself, Unexpected Demise takes a rival out, and Deadly Crescendo and Unmatched Survivability change the Critical roll.
  * Also: Much to Learn lends a talent, Unmatched Ingenuity puts a quality on an item, Unmatched Mobility gives the Pilot its maneuvers, Last One Standing removes the minions, Rousing Oratory heals strain and fills up minion groups, and duels warn when somebody breaks them.
  * Attacks with a ship weapon count them too: Full Salvo's added difficulty, Violent Consequences, and the duel warnings of This One is Mine.
* Fixed: clicking a signature ability's card also opened the ability's own window.
* The Force tab lists the character's Active Powers: every effect they keep up on anybody and the dice committed to it, each with an End button. It works when the chat card is buried or deleted. Ending a conjured item removes it and takes back its die; so does deleting the item from the Combat or Gear tab.
* Conjure: a weapon takes one quality for each activation of Protective Weapon and Dangerous Weapon, and no more can be ticked. Upgrades activated after the item was made are added with Improve Conjured Item, and Strength is divided among the objects conjured.
* Fixed: Force power upgrades that are not repeatable could be activated several times on one roll by a GM. They are now once per roll for everybody, and dice cannot be committed twice to the same upgrade. A GM may still go past a limit per round, encounter or session.
* Fixed: one roll of a two-sided power (Heal / Harm, Battle Meditation, Imbue / Exhaust, Protect / Unleash, Valor / Horrify) could be used for both sides. Imbue / Exhaust's Transference still allows it.
* Fixed: some upgrades had the wrong repeat rule: Endure's Magnitude (Improved) is not repeatable; Range of Influence and Sense, Seek's Magnitude and Strength, Heal / Harm's Duration, Imbue / Exhaust's Duration (Improved) and Suppress's Total Suppression are.
* Fixed: Burst of Speed's Mastery did not end with the dice committed to it, Endure could ignore Criticals above the character's Brawn, and Imbue / Exhaust accepted a skill not linked to the chosen characteristic.
* A difficulty die showing two threats is no longer called "1 threats" (also in German, Portuguese and Ukrainian).
* New: Dodge is asked for on each attack. When a personal weapon attack is rolled at someone with Dodge, Coordination Dodge or Unnatural Reflexes, their player (or the GM) gets a window to use it before the dice are rolled. The strain or Destiny Point is paid and the pool adjusted by itself. The attacker can press Roll Now instead of waiting. Can be switched off under Table Tools (Ask for Dodge on Each Attack).
* The Character Pilot has a Grant Maneuver button, for when a talent, a spent result or the GM gives an extra one. A granted maneuver does not count against the limit, can be taken outside the character's turn, and is gone at the end of the round.
* Spend Results: Free Maneuver and Opponent's Free Maneuver add the maneuver to the Character Pilot in combat.
* Talents and abilities sent to chat have a Use button that runs their automation, or marks a once per session / encounter / round talent used. The same is on the character sheet as a bolt on the talent's row and as Use Talent in its right-click menu.
* New: characters can send each other Glass. The paper plane on the sheet's Glass box asks who gets it, how much, and for an optional note. The money moves at once, without the other player having to accept, and a chat card only the two players and the GM can see records it. It works with no GM online as long as the other player is. Any other currency the GM has set up has the same button.
* New house rule (Table Tools, Minimum Attack Difficulty): an attack on a targeted character, adversary or vehicle always has at least one difficulty die, whatever lowers it. A die upgraded to a challenge die counts, and upgrades such as Adversary and Dodge upgrade that die.
* Fixed: an open character sheet could put an old Glass balance back. Money that arrived just before another field was changed, or before the sheet was closed, could be lost.
* The Character Pilot opens from a button in the character sheet's title bar, and from a key once one is assigned in Configure Controls.
* Swing 'Em Right Round: anyone defeated or unconscious can be picked up for one maneuver and no check, nemeses included. The offer after a hit that takes someone down covers them too.
* Fixed: a boost passed to the next ally was lost when that initiative slot was never claimed, which is common for NPCs. It now waits for the next character of that side to act, over the end of the round too, and reaches an NPC that rolls without claiming the slot. Spending after the turn was already ended no longer skips the ally whose turn it is.
* Fixed: Monk's Combat Details threw an error, and skipped its round markers and sounds, on turns whose initiative slot has no token.
* New: Update NPC Items (Configure Settings, GM only) brings the items of older NPCs up to date. Cybernetics, gear, talents, attachments, weapons and armour get the modifiers of their current version, qualities such as Accurate and Defensive take effect, cybernetics are installed, and armour gives its soak and defence.
  * The numbers on every sheet stay as they are, and on tokens already on the map: what an item now adds is taken out of the number stored underneath. Any number can be let go instead (Let It Become ...).
  * Everything is listed first, per NPC and per change, and each change can be left out. Modifiers and qualities an NPC's item already has are never touched. An NPC whose numbers do not come out as planned is put back, and every update can be undone.
  * Left for the GM to tick: equipping carried gear and weapons, and adding qualities the current version has and the NPC's copy does not.

`6.0.8`
* Signature abilities on the Talents tab are cards like the Force powers': each folds open to its text, shows what using it takes with the
  learned upgrades counted in (action, Destiny Points, check, uses per session), and has its upgrades as chips that open their text and can
  be sent to chat one by one.
* New: Force powers do what they say, from their roll card (part of Use Force Points in Table Tools).
  * Once upgrades are activated, the card offers their effects on the targeted tokens: buffs, debuffs, healing, wounds, strain, conditions, Critical Injuries and more, for all 24 powers. With no target selected, area effects offer everybody in range.
  * Unleash and Move's Push / Propel open an attack with the right skill, difficulty, damage, Critical and qualities for the character and the upgrades activated. The card has Apply Damage and Apply Crit like any other attack.
  * Protect reduces the damage of the next hit in Apply Damage (or every hit, with Duration), and its Mastery reflects an attack it stops completely.
  * Conjure puts a weapon or tool with the chosen qualities on the sheet, and takes it away when the power ends.
  * Battle Meditation, Imbue / Exhaust, Suppress, Sense, Seek, Insight, Foresee, Misdirect, Valor and the others add their dice, symbols, ranks or upgrades to the checks they affect.
  * Effects last as long as the text says, or as long as the dice committed to them. End on the card takes one off early.
  * Checks a power is combined with (Protect, Unleash, Mind Trick, Rally, Mend, Mutilate and so on) can be rolled from the Force tab.
  * Buoy and Bane count on every fear check rolled near their owner.
  * Animations set up in Automated Animations play for powers and for the attacks made with them.
* New, with Talent Automation on (talents that use the Force):
  * Roll dialog, Talents panel: talents that add Force dice to a check or change the Force Rating for it (Intuitive Shot, Essential Kill, Enhanced Leader, Makashi Finish, Saber Throw, Quick Movement, Knowledge is Power and others), Harmonious Being, Alchemical Arts, and allies' Invigorate and The Stars Align.
  * Always on: Empty Soul, Calming Aura, Font of Power and Acklay's Scything Strike.
  * Roll cards: Channel Agony, Coven, Overwhelm Emotions and One With The Universe (Supreme), and what each talent spends Force points on. Spend Results: Force Assault and Unity Assault.
  * Character Pilot: the talents that commit Force dice (Force Protection, Dread Presence, Marked for Death, Reinforce Item, Healing Trance and others), those with a check of their own (Condemnation, Fog of War, Stabilize, Purification and others), and Ichor Reserve, Forewarning, Once A Learner, Living Holocron, Inspiring Kill, Terrifying Kill and more.
  * Transmogrify (Improved) adds its Triumph (without the extra success) when the roll shows only one side's pips, and is not used up otherwise.
* Review Updates, after an OggDude import:
  * New list, Replaced by a New Version: specializations, signature abilities and Force powers in the Items directory that the data set has replaced with a new entry (Advisor by Advisor (Respec)). Ticked rows are deleted and the new one takes their place, in the same folder with the same permissions. Characters who have the old one keep it. If the careers still offer the old one, because Careers was not imported, the row is left unticked and says so.
  * New talents, specializations, signature abilities and Force powers are set to be copied to the Items directory where it holds the rest of them, into the same folder (Talents, Specializations) instead of a dated one. Ones an earlier import added and that never made it there are listed too; choosing Keep stops that.
* Fixes:
  * Two changes a player makes to the same character of somebody else at once no longer get in each other's way.
  * Strain recovery and talent checks no longer roll more Force dice than the character's Force Rating.

`6.0.7`
* Changed: Flyn's Echo now always gives an echo. The 1d10 is still compared to the points of the character's majority side:
  * Points higher than the roll: a pip of the other side (dark for a light side majority, light for a dark side one).
  * Points lower than the roll: a pip of the character's own side.
  * Points equal to the roll, or no majority: both pips, as before.
  * Before, a light side majority below the roll and a dark side majority above it got no echo at all, and a light side majority above the roll got a light pip where the book gives a dark one.
  * Results already rolled stay as they are until the next Start New Session.

`6.0.6`
* New: Force powers have a tab of their own on the sheet.
  * The Force tab appears once a character has a Force Rating of 1 or higher, on every character and NPC sheet. Until then the Talents tab only names the powers.
  * Each power is a card that folds open. Its learned upgrades are grouped by how they are used (Spend, Commit, Always On) and show their cost; click one to read it.
  * Send to Chat posts a single upgrade or the basic power, from the open upgrade or by right-clicking it.
  * Upgrades that commit Force dice can be committed and ended from the tab. Raised characteristics and upgraded skills are applied while the dice stay committed. Taking the power off the sheet gives its dice back.
* New: activate a power's upgrades from its roll card (part of Use Force Points in Table Tools).
  * The card lists the basic power and the learned upgrades with their costs. Activating one spends the pips, strain, Conflict, Destiny Point or Force dice its text asks for, and shows its text on the card.
  * Pips of the other side still cost strain and Conflict. Upgrades limited to once per round, encounter or session are remembered.
  * Buttons on the card heal or inflict wounds and strain and immobilize targets where the text says so. Successes and advantages an upgrade adds are written into the check.
  * On a skill check with Force dice in it, choose which power the pips are for.
  * Undo gives back what an activation cost, except a Destiny Point, and does not reverse wounds, strain or Immobilized already applied to targets.
* Fixes (money: some places still used the old Credits field, which has been empty since money became Glass):
  * Repairing a damaged item without the Crafting Wizard takes the parts' cost from the owner's Glass.
  * A character imported from OggDude gets their credits as Glass.
  * A character with old credits left over got them back whenever they spent their last Glass.
  * Simple Quest's shops, loot and containers use the character's Glass.

`6.0.5`
* New, with Talent Automation on (the new Mystic specializations' talents, found by name):
  * Character Pilot: Close Confidant, Strong Roots, Doomed To Fail, Overwhelming Visions, Nature's Balance, Power From Beyond, Primal Wrath, Spiritual Weapon, Sphere of Influence and Naturopath (Improved), with their higher versions. Primal Wrath is also offered on the card after Apply Damage, and Naturopath (Improved) after a Medicine check.
  * Roll dialog, Talents panel: Alone With The Force and Force of Personality (also on fear checks and roll requests).
  * Roll cards: Reversal of Fate, Display of Power and the qualities Spiritual Weapon (Supreme) grants. Spend Results: Sphere of Influence (Improved) and Overwhelming Visions.
  * Recover Strain: Unnatural Vitality rolls Force dice and spends Force points on wounds, or on a Critical Injury with the Improved version.
  * Committed Force dice end their talent when they are taken back on the sheet.
* New, with Talent Automation on (Spy talents, with their December 2026 wording):
  * Roll dialog, Talents panel: Under The Gun (rolls a wielded weapon's skill on a social check), Bedside Manners, Package Secured and False Trail. A target's False Trail is offered on the roll of whoever is checking them, minions included, and the Improved version can upgrade the difficulty instead.
  * Character Pilot: Compromised, and Package Secured for a check somebody else is about to make.
  * Roll cards, for an hour after the check: According to My Design on a check with a despair (your own, or an ally's within medium range), and No Loose Ends on your own check that failed or has threat left.
  * Spend Results: Under The Gun (Improved), Compromised, False Trail and False Trail (Improved).
* Changes:
  * Martyrdom follows its new reSpecialized wording: for 3 strain, every ally within medium range upgrades the ability of their next check once. It no longer adds a despair to the attack, and it is no longer limited to once per encounter. The card after Apply Damage still offers it, and the Character Pilot now lists it for a hit that was soaked or an injury from something else.
* Fixes:
  * Talents that limit how often one target can be affected (Doomed To Fail, Tear Asunder) no longer show as used up for the character after one use.
  * Unticking Valuable Facts in the roll dialog takes its triumph back out of the pool.

`6.0.4`
* Fixes:
  * The sidebar fix from 6.0.3 no longer leaves a leftover behind on tabs a player cannot see, which could have clashed with a module that changes the same tab.

`6.0.3`
* Fixes:
  * The sidebar's tabs could stop responding after first loading into a world, leaving you stuck on Chat until a reload. It happened when a chat message arrived while images in the chat log were still loading (a Foundry bug). The tabs also no longer wait for those images before they respond.

`6.0.2`
* Changes:
  * Specialization, Force power and signature ability trees are compact again: one long talent no longer makes every box in its row as tall as itself. Texts up to six lines show in full. A longer one shows five lines and a Show More link, which opens it over the boxes below without moving the rest of the tree. One box is open at a time.
* Fixes:
  * A scrollbar appearing in a tree no longer narrows its boxes and rewraps their text.

`6.0.1`
* Changes:
  * Destiny tracker: Roll Critical, GM Destiny, Start New Session and End Encounter now sit in a row under the Destiny Points instead of in a column beside them, so the tracker takes up less of the screen. The Group Manager button stays on the left.
  * Request Destiny Roll is gone. Set the pool by hand: SHIFT+click adds a point and CTRL+click removes one. Start New Session does everything else the button did (session talents, bond invocations, Destiny Rerolls, Flyn's Echo).
  * Starting a new session (Start New Session, under the Destiny Points) now gives once-per-encounter talents back too, also when the last encounter was never ended or its combat is still running. Everything else counted by the same encounter follows: the rising price of resisting Sunder, a weapon that ran out of ammunition, and items' once-per-encounter rules. The strain recovery and Medicine limits still wait for the encounter to end.
  * Specialization, Force power and signature ability trees: every box is now as tall as its text, and the tree scrolls instead of each box, so nothing is cut off at the bottom. Only the longest texts (more than 18 lines) are shortened, with a Show More link that opens them. The text is slightly larger, the windows open wider, and a long upgrade name wraps instead of being cut ("Magnitude (Imp"). The name and cost on signature abilities are readable again.
* Fixes:
  * In a world where no session had ever been started, the first Bond Invocation or Destiny Reroll counted as a new session, and gave every character their once-per-session talents back.

`6.0.0`
* New:
  * Special Ammo (with FFG Star Wars Enhancements 3.1.4 and Crafting Wizard 0.5.36) no longer needs names typed into the weapon:
    * The roll dialog has an Ammo dropdown for the weapon, its second weapon and a vehicle's guns. Changing it rebuilds the dice, and the weapon stays loaded with it. The weapon's row on the character, NPC or vehicle sheet shows what is loaded and changes it too.
    * Weapons accept types of ammo (Simple, Solid, Smart, Anti-Material, Micro-Rocket, Grenade, Mortar, Missile, Torpedo), and each ammo item has one. Name filters already typed in keep working.
    * Drag ammo onto a weapon, on its row or its sheet, to load it. That switches Special Ammo on and adds the type or name when it is missing.
    * Ammo is unlimited while at least one is carried, unless the ammo has Limited Ammo, or the weapon does: one item then holds that many shots. An ammo Threshold (a magazine) and the Unlimited box work as before.
    * When the loaded item is gone, another stack of the same name is used. Otherwise the weapon asks for other ammo.
* Changes:
  * A weapon with nothing to fire cannot be fired, and Overpowered's free attack needs a round too. A weapon that takes only Anti-Material, Micro-Rocket, Grenade, Mortar, Missile or Torpedo ammo needs some loaded; the others also have their Standard Rounds.
  * Running out of ammunition through threat or despair stops the weapon from firing that ammo for the rest of the encounter. Before, it did something only on weapons with Enable Ammo. Reload, on the weapon's row and in the roll dialog, clears it, and other ammo can still be fired.
  * NPC Generator: the Talents and Equipment box no longer shrinks to a line and a half. It grows with what is in it, up to 45% of the window, and the bar above it can be dragged to any height (remembered per user; double-click the bar for automatic).
  * The roll dialogs of fear checks and hazards name the character who is rolling.
* Fixes:
  * Double-clicking Roll made two rolls from one dialog, and charged its ammo, strain and one-time statuses twice.
  * A fear check on several characters the GM rolls for only showed the last one's roll dialog, and the others stayed on "waiting for the roll". The dialogs now open one after another. Falls on several characters did the same.
  * Two fear check results, or both duelists' rolls in a Force duel, arriving at the same moment no longer erase each other on the card.
  * A weapon or armour with an empty Damage, Critical or other number box, or a modifier with no value, showed NaN and dealt no usable damage. An empty box now counts as 0.
  * A weapon whose damage is reduced to exactly 0 (a base of 3 with -3) dealt its base damage. It now deals 0 plus the successes, on the card, in Apply Damage, Spend Results, Two-Weapon Combat and Attack Boosts, and the sheet's weapon list shows the 0. The same goes for a Critical rating.
  * Use as Gear and Use as Weapon no longer log a deprecation warning.
  * Losing Power to Shields and Shields Down ask which defence zone was hit. Pressing Cancel there still took a point off every zone (Shields Down) or left an effect that did nothing. It now changes nothing and says so in chat.
  * The two guided tours, Actor Guide and Edit Mode, could not be started.
  * Flyn's Echo:
    * An echo used up before a fight was missing for the whole fight. It now comes back when a combat starts, as well as when an encounter ends.
    * A roll dialog already open when an echo was applied or removed kept showing the old pips (the roll itself was right).
    * An echo switched off by hand was deleted by the character's next Force check, and left behind beside a new one at the end of the encounter.
    * A session roll and the end of an encounter landing at the same moment gave a character the same echo twice (two icons, one pip).
  * A vehicle sheet's backup hyperdrive was lost as soon as it was typed. It is now saved.
  * The Character Pilot's ranges, and anything else measured between tokens, used a token's old position until its move had finished on screen.
  * Crafting Wizard checks (with Crafting Wizard 0.5.34): Master Cyberneticist and Eye for Detail were offered a second time, in the roll dialog and on the roll card, beside the wizard's own.
  * OggDude import:
    * Importing over an existing import could add an entry a second time (a duplicate "Comlink (handheld)", for example).
    * About 40 attachments showed OggDude's codes in place of names. SUBQUALINACCURATE is now "Reduce Inaccurate by 1", REMQUALSUNDER "Remove Sunder" and QUICKDR "Quick Draw".
    * The Meditation Focus, Demon Mask and Talisman of Iron Fists named themselves in their Base Mods in place of their rule.
    * A modifier with an empty key lost its text (the Grappler 213 Tactical Tractor Beam's rule).
    * Vehicles:
      * Every mounted weapon was imported as one, whatever the data said (a Victory-class has 20 of one). The number is now kept.
      * Weapons of personal scale (the repeating blaster on a 74-Z) and weapons described in the vehicle's own entry (the Vulture's Walker Legs) were left out. Personal-scale ones are listed with the cargo as "(Mounted)" and take up no room.
      * A quality the vehicle gives a weapon replaces the weapon's own one of the same name (it had both Limited Ammo 3 and Limited Ammo 6).
      * Consumables always said one month, hyperdrive classes of 0.8 and 1.5 lost their fraction, and Restricted was not set.
      * Crew, maximum altitude, built-in attachments and special rules are added to the description.
      * A vehicle whose data has a silhouette picture failed to import.
      * Importing over existing vehicles does not touch the weapons on them. Tick Delete Existing Compendiums to get the corrected weapons.
    * The class "The High and Mighty" and the hook "A Higher Calling" share a key and overwrote each other. Both are now imported, and Review Updates no longer offers to turn one into the other.

`5.0.28`
* New:
  * More of the table's house rules:
    * A weapon's Critical rating can be triggered at most six times on one attack, so +50 to the roll. Lethal Blows, Vicious and earlier injuries still add to that. Each weapon of a Two-Weapon attack has its own six.
    * Sunder: a player character or nemesis can suffer strain to keep the item whole. Spend Results no longer damages their item at once; a chat card asks, and the owner or the GM answers. It costs 1 strain the first time in an encounter and one more each time after.
    * Sunder: a vehicle can only be Sundered by an attack that damages it, and Sunder now picks from the vehicle's own weapons (it used to find nothing). Both Sunder rules switch off in Configure Settings, Table Tools (Sunder Rules).
    * Precision Strike: each Critical Injury can be chosen once per encounter by the same character. The target's Durable, Tenacious and items that lower Critical Injuries come off the chosen injury's highest number, which can turn it into a lesser one.
    * Inspiring Rhetoric can be used once per encounter out of combat. In a fight it is not limited.
    * Flashback: a button in a player character's Character Pilot. It takes 2 or more strain and, if ticked, a Destiny Point, and posts what was prepared. Switched off with Flashbacks in Table Tools.
    * Surrender and Sacrifice: when a player character's wounds pass their threshold, a chat card gives the choice to the player (or the GM).
      * Go Down rolls the Critical Injury. The card stays open until the injury lands.
      * Surrender: no Critical Injury, Unconscious until the encounter ends even if healed, and one dark side Destiny Point flips to light. The character comes to once the encounter is over and they are healed within their threshold, or at the start of the next one, which heals them to half their threshold.
      * Sacrifice: the player writes what the deed accomplishes and whether the character may be brought back. The GM closes it with Deed Done, which marks them Defeated. Brought Back can be used once per character.
    * Dying: The End is Nigh and Dead kill a player character only the third time either is suffered, counted on the Death Tracker. Dead fills a dot by itself; for The End is Nigh the player counts it or lets it play out by the rules, without a dot. An injury that does kill offers Sacrifice. For a nemesis the GM gets a private card to count it. An injury that a talent replaces or cancels (Precision Strike, Stronger Than Flesh) gives its dot back; healing one does not.
    * All of this switches off with Surrender, Sacrifice and Dying in Table Tools. Falls and other hazards leave the Critical Injury for going down to the card, with a long fall's bonus.
    * Anti-Vehicle: a Sheet Option on personal weapons. Against a vehicle the weapon deals its damage divided by 10, rounded up, as vehicle damage, and Armour comes off that. Any Missile Tube (the Jetpack Missile Tube too) and weapons with Anti-Vehicle in their name have it without ticking anything.
  * The NPC Generator has a Randomize panel. Pick a role (Soldier, Sniper, Medic, Bounty Hunter and nine more), a power level from 1 to 5 and any add-ons (Imperial, Rebel, Underworld, Droid, Low-Tech, Veteran, ...), and it fills the window in: species, characteristics, skills, talents, equipment, thresholds and a name. The role and power tables are based on the generator in the original system's 2.1.0.
    * Everything stays editable. The dice beside a section rolls only that section, the lock keeps it as it is, and Undo Roll goes back. Items you picked yourself are never replaced, and a name or species you set by hand locks itself.
    * It uses the world's own skill list, picks World Items before compendium ones, and only gives equipment that suits the role. Items without any OggDude tags (a table's own creations) are never picked at random.
    * A species is optional: lock Species while it says (No Species) and rolled NPCs get none.
    * Name Lists (GM) changes the words names are made from, for the role, its add-ons or one species.
    * Abilities and Force powers are not rolled; a Force user gets a Force rating and Force talents.
  * An NPC can be given a species in the generator. It adds the species with its abilities, talents and silhouette, and leaves the characteristics and thresholds as set. Minions, which cannot hold a species, get its abilities, talents and silhouette.
  * Max Rarity and No Restricted in the generator's item browser. Randomize keeps to them too.
  * GM Destiny: a GM window for the table's rules on spending Destiny Points for NPCs. Open it from the token controls, the destiny tracker's menu or the Combat Carousel, whose button lights up when a player character's turn ends.
    * At the end of a player character's turn: a rival attacks (1 point) or a nemesis does (2), an NPC takes a maneuver (1), uses a Force power that is not an attack (2), or makes a check to end an effect it is under (1). Burn and Ensnare cannot be ended this way. At any other time the window asks before going ahead.
    * At any time: Winded, Knocked Senseless, The End is Nigh or Dead is taken off an NPC (2 points), with the Defeated mark if you want.
    * The points flip from dark to light and a chat line says what they bought. Closing a roll dialog without rolling costs nothing. The NPC keeps the action and maneuvers of its own turn.
    * It can be switched off in Configure Settings, Table Tools (GM Destiny Spends).
  * Four unique abilities work by themselves (part of Talent Automation), for any character with an ability of that name:
    * Shared Memories: equipping a weapon in combat, or attacking for the first time in an encounter with one already in hand, offers Mechanics for its rolls with the weapon's own characteristic, for 2 strain or as a maneuver. The weapon shows a badge while it lasts and goes back to its own skill when the encounter ends. It can be on several weapons at once; a Despair in Spend Results ends it on the weapon that rolled and deals 3 strain.
    * Voice In My Head: the GM right-clicks one of the character's roll cards and adds a Despair, once per encounter. The result changes with it, and the Despair can be spent. A reroll of the card does not keep it.
    * Clérisseau Ingenuity (or Personal Customizations): Add Hard Point in the menu of the character's own weapons and armour rolls a Daunting Mechanics check; a success adds a hard point, twice per item at most. The sheet shows 1/2 or 2/2 beside HP. In anyone else's hands, attachments that need those hard points do nothing and are marked on the sheet.
    * Knick Knacks: a line on the Crafting Wizard's Finish step (needs Crafting Wizard 0.5.31, which also offers Add Hard Point after a craft and in its Repair window).
  * Characteristic Special Abilities work from the Character Pilot (part of Talent Automation). A characteristic of 3 or more gives one use per session, and one more for each rating above 3; everything in that characteristic's list draws on the same uses. Entries that say once per session keep that limit of their own. A new session (Request Destiny Roll or Start New Session) gives the uses back.
    * Brawn's boost dice are a tick box in the roll dialog. Agility's "the attack misses" and Willpower's "one below" also show on the card after the damage is applied.
    * With no uses left, players are refused and the GM is asked.
  * The other characters' unique abilities and flaws work by themselves too, found by name on any character:
    * In the roll dialog's Talents panel: Power Allocation, Personalized Rig, Everyone Has A Tell, Menacing Stare, A True Professional, Shift Never Ends, Brute Strength, Technological Incompatibility, Find The Manual, Double Agent, Edith's Insight and Been Around The Block (for an ally or himself).
    * On attacks: Harmless (2 strain, or 2 wounds for attackers without strain), Antique Safeguards, Hunter-Killer Training, Custom Arsenal, Dual Purpose, Magical Imbalance's fear, and Get Away From da Boss!, which blocks attacks on the guarded one outright.
    * After the damage: Swing 'Em Right Round (the body swung is hurt too), Been Around The Block's Direct, Blood Drain.
    * In the Character Pilot: Cybernetic Face, Strength of the Ancients (rooted works with either form), Blood Drain and its drug, Nature's Bounty, Antique Overdrive Emitter, Celestial Heritage, Vehicle Uplink, Shift Never Ends, Tell Your Mother I Said..., Dual Purpose, Custom Arsenal, Hunter-Killer Training, Double Agent's suspicion, Edith's Insight, Personalized Rig.
    * Force checks: Blank's two boosts, Gadencian Training's light pip and its free dark one.
    * Spend Results: Inadequate Hardware (1 strain or 1 wound per threat), Dual Purpose, Tell Your Mother I Said...
    * A new session posts a card with a button for each character it may concern: Nature's Bounty (leftover fruits spoil, three new ones grow) and a missed blood drug (2 strain, 2 setback until it is taken). Nothing happens unless its button is pressed, so nobody pays for a session they did not play. The same two are in the Character Pilot, where the missed drug can also be cleared.
    * Blood Drain holds six charges at most and drains each body once per session (a minion group once per minion lost); the GM can go on anyway. Dual Purpose needs two copies of the same weapon, a renamed copy included.
    * An answered button on a reaction card now goes from everyone's chat at once.
    * Where a character already has a modifier ability for one of these ("Cybernetic Face (Name)", "Ancients (Large Modifier)", "Crippling Sickness (Setback Modifier)"), the Pilot switches that ability on and off instead of adding its own numbers, so nothing counts twice.
    * Magical Ordnance, Poisoner's Craft, Incapacitation Protocols and Find The Manual's directives need Crafting Wizard 0.5.33.
* Changed:
  * The generator's totals now count what picked talents add (Toughened, Grit, Enduring, Force Rating) and what equipped items add besides armour's soak and defence (Defensive, Deflection, a power armour's Brawn), as the created NPC's sheet does.
* Fixes:
  * Deflection on nine shields (Cortosis Shield, Riot Shield, Kyuzo War Shield, ...) gave melee defence instead of ranged defence. Correcting a quality's modifier left the old one applied under the hood; it now follows the correction.
  * Weapons dragged from an imported compendium gave no Defensive or Deflection at all. They now do as soon as they are equipped.
  * Weapons and armour already in the Items directory or on characters are repaired once, when a GM first opens the world on this version (listed in the console). NPCs only have wrongly applied qualities corrected; missing ones are not added, since an imported stat block's defence already counts them. `game.ffg.repairModifierEffectTargets()` runs it again.
  * Repairing an item (without the Crafting Wizard) and a crafted weapon's Jarring flaw counted a Triumph's success and a Despair's failure twice: a tie with a Triumph passed, and one net success with a Despair failed. The Crafting Wizard had the same mistake in its repair, cybernetic install, talisman and Reverse Engineering checks, fixed in its 0.5.32.
  * A talent marker on someone who was not in the initiative tracker (an ally guarded with Body Guard) never ended. It now ends at the right turn, and with the encounter.
  * A character with an ability named "Antique Overdrive ..." or "Antique Pilot" was taken for an antique droid (automatic Critical from Ion, no Medicine).
  * An OggDude import with Skills ticked beside Gear, Armor or Item Attachments lost every plain skill modifier: Hologoggles and holocrons gave no career skill, Cybernetic Eyes no Vigilance and Perception, and attachment mods showed a raw key ("PERC"). Only the skill's name was left in the description. Importing the same data set again puts them back; Review Updates then lists the copies.

`5.0.27`
* New:
  * Career Powers, from the reSpecialized Project (Configure Settings > Table Tools, on by default). Force-sensitive careers and specializations list Force powers:
    * A Force career lets the character pick the basic power of one of its two powers for free, and so does the starting specialization. Picking a power the character already has gives one upgrade it could buy next instead.
    * A character who was not a Force user and buys a Force specialization later gets that free pick too, and Force Rating 1 if they had none. Further Force specializations give no free power.
    * Every listed power's basic power costs 5 XP less (never under 5), both in the sheet's purchase window and when dropped on the sheet. It does not stack with the Mentor discount, which stays for other powers.
    * Padawan gives one power of the player's choice and Master two different ones, never a Mastery upgrade. Master's are free whenever it is taken; Padawan's, taken as an additional specialization, is discounted instead.
    * A pick left for later waits beside the Force powers on the sheet. Free picks are in the XP log at 0 XP; refunding one opens the pick again, and a specialization cannot be refunded while its free power is still there.
    * The powers are listed on the career sheet's Career tab and the specialization sheet's career skills tab, where they can be changed by dropping Force powers in. Existing characters get the discounts but no free picks; a GM can give one from the career or specialization on the character.
  * Set Disposition is in the combat tab too, beside Roll All, Roll NPCs and Add Slot. It opens the same window as the Token controls button and, like them, shows for the GM once the encounter has combatants.
* Changed:
  * Foundry V14 is now required (`minimum: 14`). Support for V13 has been removed, with the code that only V13 used and the fix for Monk's Combat Details 13.x. A world still on V13 has to stay on 5.0.26.
* Fixes:
  * With the chat set to a private, blind or self message, a Critical Injury / Hit roll's Dice So Nice animation was still shown to everyone; only the card was private.
  * Deleting a modifier from an attachment opened on its own (Items directory > the attachment's modifications editor) took its effect away but the row came back. It now stays deleted.
  * Deleting a modifier in the editors for qualities, attachments, talents, Force powers and signature abilities no longer logs a Foundry deprecation warning.
  * Changing a token's disposition during an encounter moved it to its new side in the combat tracker only for the GM who used Set Disposition. Players (and the token's own settings window) kept the old sides, so a player could not claim a slot that had just become Friendly. Every tracker now follows, and the initiative strip with it.
  * Dropping a Force power, specialization, signature ability or Genesys talent on a character and pressing Purchase without enough XP warned, then added it for free anyway. Now nothing is added. Closing the Purchase / Grant window with its X also adds nothing (it used to grant the item); Grant is still the way to add one at no cost.

`5.0.26`
* New:
  * Item rules in flags (`helpers/item-rules.js`), for modules such as the Crafting Wizard to give an item its own rules:
    * `flags.starwarsffg.critRollModifier` on a weapon, or on the ammo loaded in it: added to the Critical Injury roll of the crits it scores (Apply Crit's Additional Modifier, with a notice). A crafted weapon's Blunted Edge or Undercalibrated is -10.
    * `flags.starwarsffg.spendCosts` (`{ key: change }`) on a weapon or its loaded ammo: what its attack's spends cost in advantage, by quality key (`blast`, `guided`, `knockdown`, ...) or Spend Results option id (`dropWeapon` is Disarm). Never below 1; the triumph price stays.
    * `flags.starwarsffg.incomingSpendCosts` on an equipped item: the same for attacks against its owner (Top-Heavy armour makes Knockdown cheaper against the wearer, a Knuckle Guard makes Disarm dearer).
    * `flags.starwarsffg.fallReduction` (`{ damage, strain }`) on an equipped item: less damage and strain from a fall (Hazards), said on the card.
    * `flags.starwarsffg.firstCheck`: dice an item adds to its owner's checks - the first check of an encounter or session, once, always, or the next check only - on the item's own skills, its weapon's attacks, combat checks, chosen skills or any check, with an optional tick box in the roll dialog, a strain cost, or dice for the check after. The roll dialog lists each one it lays on, and the roll stamps the ones it used.
    * `flags.starwarsffg.attackSituations` / `incomingAttackSituations`: dice on attacks at long range, while engaged, against a non-vehicle, a grappled target, a target in cover or after a move; the incoming ones on attacks against the item's owner (Glare at long range).
    * `flags.starwarsffg.weaponModes`: a Mode dropdown in the roll dialog (damage, Critical, qualities and a note for the shot; Rapid Heating's damage to the weapon after it).
    * `flags.starwarsffg.threatOptions`: an "Item Rules" group in Spend Results for the threat and despair an item's flaws can cost (strain or wounds to the user, prone, the next check, out of ammo, dropped, broken, 1 less damage, a note). Loaded ammo brings its own.
    * `flags.starwarsffg.damageRules`: Static Charged (strain with wounds), Made to Kill (wounds only), Numbing (Critical feedback), Jarring / Hot Grip / Back-Blast after the shot, Trainer's Mark.
    * Also `poorRecoil` (setback with Auto-fire), `noAutoFire`, `incomingCritRating` (Spend Results' Critical price against the owner), `incomingCritRoll` (Apply Crit), `healDifficulty` (Medicine on the owner), `grantsTalents` (talents the owner counts as having while it is equipped), Ion's `ionShielded` (the hit lands and does nothing, as with the sheet's Ion Resistant option) / `ionSlowBoot` / `ionReboot` (a Reboot button in Ion's repair, once a session), `sessionStrain`, `sessionLock` (a Destiny Point to use the item this session, from a lock badge on the sheet), and droid actor flags (unskilled setback / upgrade, Pain-Averse, Mood-Killer, Inarticulate, incoming boost).
  * Item damage on every item (`helpers/item-damage.js`): Minor / Moderate / Major, written by Sunder, the Spend Results "weapon damaged" option and modules. Gear keeps it in `flags.starwarsffg.itemDamage` (the Crafting Wizard's old tool-damage flag and name tag are read and moved over); weapons, armour and ship weapons keep `system.status`. Damaged armour loses defence (Minor) and soak (Moderate), damaged gear adds setback or difficulty on its skills, and Major switches an item's effects off. A wrench badge on the sheet row opens a repair (the Crafting Wizard's when it is installed: 25 / 50 / 75% of the price, Easy / Average / Hard Mechanics). `flags.starwarsffg.onDamage` / `onRepair` / `repair` let an item take worse damage, hurt its user or cost more to repair.
  * A weapon's own quality switched off (`system.active: false`) no longer adds its dice or activations.
  * Damaged armour takes only its own defence and soak off (it no longer cuts a shield's or a talent's), damaged gear also burdens its chosen tool skills (`flags.starwarsffg.toolSkills`), Sunder damages a weapon the target wields (not armour or gear), and gear spends that work "from any check" (a potion's Volatile, a tool's Brittle) are offered while the gear is carried, not only equipped.
  * `game.ffg.ItemDamage`, `game.ffg.ItemRules`, `game.ffg.applyToTargetActor`, `game.ffg.payDestiny`; GM bridge ops "item-damage" and "next-dice".
  * A cybernetic's Spend Results options (Glitchy and the like) are offered only while it is installed (equipped), like its modifiers; other carried gear (a potion's Volatile, a tool's Brittle) still counts while carried.
  * `game.ffg.modifierEffects(item, sources)`: the optional embedded quality / attachment entries limit it to those, so rows an item had without an effect stay as they are (the Crafting Wizard's Update Crafted Items).
  * Attachments can be carried loose. Drop one on a character, minion, rival or nemesis and it is listed under the gear as a Loose Attachment (quantity, trade, edit, delete); it does nothing there. Drag it onto an open weapon or armour sheet to install it, which takes one off the stack.
  * Ship weapons can track ammo (Sheet Options > Enable Ammo, as on personal weapons): a crew roll spends a round and an empty weapon is refused. The rounds are kept in `flags.starwarsffg.ammo` (`helpers/weapon-ammo.js`).
  * New modifier types. Skill Add Downgrade, and thirteen that reach every skill of a characteristic: Characteristic Boost, Setback, Remove Setback, Add Upgrade, Add Downgrade, Add Advantage, Add Success, Add Triumph, Add Threat, Add Failure, Add Despair, Add Light and Add Dark. They follow the characteristic each skill uses on that character.
  * Vehicles show Price, Rarity and Restricted on their description tab.
  * Mount (Sheet Options, on characters, minions, rivals and nemeses): the creature's Speed and Handling. Left blank, the highest speed is half its Agility rounded up and the handling is Agility - silhouette - Willpower.
  * Silhouette on characters, NPCs and species. Left blank, it is what an ability named "Silhouette N" or the species' description states, else 1. Silhouette modifiers on attacks, and Ram and Knockdown's costs, use it before the size of the token.
* Fixes (most of them found comparing with upstream 2.1.0):
  * Two sources of Force Boost on one skill added the Force Rating twice, and a ranked Force Rating talent counted once in that figure.
  * Automatic triumph, despair, light and dark on Cool or Vigilance were lost in initiative rolls.
  * A modification inside an attachment gave its modifiers once whatever its rank. Items already carrying one correct themselves the next time the attachment is edited or the item is equipped.
  * Armour whose qualities or attachments add Defense showed its base Defense on its own sheet. The character's Defense was always right.
  * Adversary importer: melee and brawl weapons get Brawn as their damage characteristic, and a "plus damage" weapon's bonus is no longer counted twice. Adversaries already imported keep their old figures until imported again.
  * Links in a homestead's description work.
  * A custom status with the id of an existing one no longer replaces it; it is skipped with a console warning.
  * A weapon out of ammo is refused from its hotbar macro too, and from a dice pool card sent to a player.
  * Firing a ship weapon from the crew list's role button builds the same pool as the weapon's own button. It used to leave out the weapon's damage state, its and the ship's skill modifiers, the target's defence and the silhouettes.
  * A skill's dice sources no longer list items whose effects are switched off.

`5.0.25`
* Fixes:
  * Qualities built in code (`game.ffg.qualityEntry`, which the Crafting Wizard uses for every quality it puts on a crafted item) now carry the quality's own modifiers from the world's quality item, so they work like imported ones and stack by rank with the weapon's own: an attachment's Accurate 2 on a weapon with Accurate 1 rolls three boost dice, Inaccurate adds its setback die, Superior adds its damage and advantage. They used to carry none, so such a quality showed on the sheet but changed no roll.
  * The quality lookup now finds "Superior (Weapons)", "Inferior (Armor, Soak)" and the like under their plain name, and takes the version for the kind of item ("weapon" unless told "armour", or the kind the asked-for name gives). It used to miss them and fall back on a compendium copy without modifiers.
* New:
  * `game.ffg.qualityEntry(name, rank, kind)`: the optional kind picks the weapon or armour version of a quality.
  * `game.ffg.modifierEffects(item)`: creates the Active Effects an item built in code is missing for the actor modifiers of its qualities and attachments (a shield's Defensive / Deflection), as an attachment drop does. The Crafting Wizard calls it, so a crafted shield gives its defence when equipped.

`5.0.24`
* Fixes:
  * A roll made only of fixed results (the check rolled at the table and typed into the roll dialog's results, with no dice left in the pool) now cancels success against failure and advantage against threat. It used to keep the raw counts, so 2 success and 3 failure came out as a success with failures beside it, and the Crafting Wizard (and anything else reading the result) treated it as a success with advantage to spend. Rolls with dice in them were never affected.
  * The chat card of such a roll now shows the typed-in symbols, the "Check succeeded" / "Check failed" line and the totals; it used to show nothing but the Spend strip.
  * Special Ammo: a grenade, missile or other weapon loaded as a launcher's ammo is now what the launcher fires. Its damage and Critical rating replace the launcher's (the launcher's own attachments and the roll's Attack Boosts still apply on top), and each of its qualities replaces the launcher's quality of the same name: a Z50 (Blast 6) firing an Adhesive Grenade (Blast 4) hits with damage 4, Critical 5, Blast 4, where it used to use the Z50's damage 8 with Blast 10. The launcher keeps its other qualities (Cumbersome), and the dice a replaced quality added to the launcher's pool are left out too (the grenade's own are added). Attachments on the grenade count: their damage, Critical, qualities and dice, also after Use as Gear. Ammo with no Critical rating ("-") leaves the attack with none: the card shows Critical 0, and Spend Results offers no Critical.
* New:
  * Use as Gear / Use as Weapon, in an inventory weapon's sheet menu (the ⋮ button): switches the item between weapon and gear and back. It keeps its id (a launcher that has it loaded still does), its qualities, attachments, quantity and ammo settings; the weapon's damage, Critical, range and skill are kept aside and come back with Use as Weapon, and gear switched from a weapon still fires with them as Special Ammo.
  * `game.ffg.qualityEntry(name, rank)`: a quality ready to embed on a weapon, with the world's or a compendium's description and icon.

`5.0.23`
* Fixes:
  * Typing in a description could delete nearly all of it (reported on the SmartTranq attachment). It took one letter typed into a paragraph that has a blank line made of two line breaks, as most imported descriptions do, and closing the sheet then saved the loss. The bug is in Foundry's own text editor, so it also hit journal pages and every other description; the system now works around it everywhere.
  * Ship attachments can be dragged from one vehicle's sheet to another, which copies them as it does ship weapons. Dragging one on its own vehicle's sheet sorts it. Their rows looked draggable but carried nothing.

`5.0.22`
* Fixes:
  * Weapons, armour and gear dragged from a character sheet can now be dropped anywhere that takes an item. The sheet labelled them in a format of its own, so other windows refused them: the item pickers of LoboWerewolf's modules (Cooking Pot, Christmas Tree) answered "Only items can be dropped here." Dropping one on another sheet still copies it, dropping it on its own sheet still sorts it, and a weapon on the hotbar still makes an attack macro.
  * Because they now count as ordinary items, they also behave like one elsewhere: dropped on the Items sidebar they make a copy there, and dropped on the map, Monk's Active Tile Triggers makes a pickup tile for a GM (its "Drop Item on Canvas" setting).
  * Only item modifiers can be dropped on the attachment editor. Any other item used to be added to the attachment as a modification.

`5.0.21`
* Fixes:
  * The character sheet's header menu (the three dots) listed a "LoboWerewolf" entry that did nothing when clicked. LoboWerewolf Hub draws its own paw button in the sheet's header, which opens its menu (Backpack, and the Financial System wallet where it is shown); the menu entry was a second, empty copy of it that the system added. Only the paw button is left.

`5.0.20`
* Foundry 14.371: marked as verified on the new build (on 5.0.19 Foundry showed the system as unverified). Checked against the release's breaking changes and tested in a copy of Zyraitix as a GM and as a player, with nothing else to change:
  * Script macros a Player-role user makes by dragging a weapon or skill to the hotbar now need a GM's approval before anyone else can run them. The player who made one owns it and runs it as before. At Zyraitix's Trusted role no approval is needed.
  * Creating a document with an id that already exists is now refused. The system only does this for status effects, after checking that the actor does not already have them.
  * The dice pool, its roll and the chat card work with 14.371's new roll formula parser.

`5.0.19`
* Fixes:
  * Opening Crew Roles (Configure Settings) while the Data Importer was open closed the importer and put Crew Roles in its place, since both windows had the same id. Crew Roles has its own window now, and its title says Crew Roles instead of UI Settings Manager.
  * The chat card menu's Reroll and Escalate, and the character sheet's right-click menus (skills, Send to Chat, Duplicate, Give To, Improvised Detonation), used the menu entry names Foundry 14 has deprecated, which logged a warning in the console and will stop working in Foundry 16. They now use the new names on V14 and the old ones on V13.
  * A roll made from a character sheet opened from the Actors directory named no token, even with the character's token selected, so modules that find the roller through its token (attack animations, Chat Portrait's token image) found nothing. A roll now names the character's token on the scene in view, the selected one first (the card still shows the character's name). This covers the roll dialog and Rest's wound roll.
  * A weapon quality whose rank is stored as text, as on many imported weapons, showed a 0 in front of its rank on roll cards and weapon sheets: "Pierce 04", "Cumbersome 03". The ranks are added as numbers now. The damage applied was always right.
* Fixes (OggDude import):
  * Weapon, armour and gear qualities (Pierce, Stun Setting, Blast...) were lost on import unless the world had an Item Modifier compendium, which an OggDude data set almost never allows: OggDude keeps its quality definitions inside the program and does not export them. Every compendium weapon came out with only its text-only "Unique Mod" entries, so anything taken from the compendium (the Shop Generator's stock, a sheet drop) had no qualities. The importer now uses the world's own quality items (the Items directory's "Qualities" folder) and, for any the world lacks, OggDude's built-in list that ships with the system. Tested on a copy of Zyraitix with the 3 Dec data set: 410 of 425 weapons got their qualities back (the other 15 have none in the data).
  * Review Updates now compares and updates qualities too, so it offers to put them back on copies that came out of the compendium without them. Before, with no Item Modifier compendium, it compared only the "Unique Mod" entries.
  * Review Updates counted a copy as customized when its text differed only in how a character was written (`&rsquo;` against `’`), which marked many copies' qualities as customized. Such entities are read as the character now.
  * Qualities that change an item's stats (your world's Inferior: -1 damage, Superior: +1) were counted twice on imported weapons: the data set's damage is already the book's finished figure. The importer now takes the quality's change back out of the base, so a 12 Defender ends at the data set's 5, not 4. A "+0 damage" on a quality item (your Auto-Fire) is no longer copied onto every weapon, and the "(Droid Only)" variants of Vicious and Stun Damage get the rules text of the quality they vary, not only their name.
  * Review Updates read `<span>aa</span>` and two `<span>a</span>` dice symbols as different texts, and counted a "+0" stat modifier as a change. Both are read as what they do now: Auto-Fire, Guided and others no longer show as customized on every copy.
  * Gear and armour modifiers were lost or garbled on import, so items taken from the compendium (a sheet drop, the Shop Generator) lacked them:
    * Skill ranks did nothing (Cybernetic Eyes, Immune Implant): they were stored under the skill's name, not a modifier key, so no Active Effect was made.
    * "Upgrade the ability of a check" became "+0 skill rank" (Mimetic Suit, Zephyr Stealth Suit, BPEA-1A Cascader, Skulljack); it is an upgrade now.
    * A modifier for every Brawn / Agility or every Knowledge skill collapsed into one skill with the counts added up (Biogel Suit: 4 setback on Athletics, 7 on Coordination); there is one per skill now. An entry with two dice (Physician's Kit: a boost and an advantage) kept only the last.
    * Encumbrance threshold (backpacks, belts, Hauling Harness), Implant Armor's soak, Bardottan Sphere's Force rating, the Toughened talent (Cyber Heart, Personal Exosuit: +2 wounds per rank) and weapons' boost / setback keys were dropped; they are modifiers now. "Cannot deal Strain damage." (Blast Knuckles, Vibroknucklers, S-1 Vamblades) is the weapon's Special again, and other rules OggDude only names (a talent the item grants, "Carry 3 items up to Encumbrance 1") are written into the description.
    * Career skills (Sanctuary Holocron, Hologoggles) had the value 0 and did not count.
    * Two modifiers of one item made in the same millisecond took the same key and overwrote each other.
    * A dice modifier's rule in words ("upgrade all Charm, Deception and Leadership checks once") is now written into the description too, as a text modifier's is.
* Fixes (character building):
  * Removing a species left its abilities (Ryn's, for instance) on the character: they were marked in a field the ability's data model drops on save. They are marked with a flag now, and characters made before this are matched by the species' ability names.
  * XP log entries were dated in UTC, so an evening purchase was logged under the next day. They use your local date now.
  * The Modifiers tab on character and minion sheets did nothing: its rows were saved but never applied (since the original fork). Each row is now an Active Effect named after it ("Modifier: Wounds +2"), made, changed and removed with the row, and the dice breakdown lists it as "Modifier". Turn one off in the Effects tab to keep the row without applying it. Rows changed while edit mode is on apply when it is turned off. The Soak and skill rank entries the old SWA adversary importer stored in that list are a record of figures already in the stat block, and are still not applied. Tested on a character (Wounds, Athletics boost through the roll dialog, edit mode, delete) and a minion.
* Fixes (Foundry 14):
  * Removing a modifier, a custom skill or a talent tree modifier, and several other deletions, used a deletion syntax Foundry 14 deprecates (a console warning each time) and Foundry 16 removes. Every Actor and Item update now turns it into Foundry 14's own deletion operator before it is sent, so nothing warns and nothing breaks on V16. Tested: modifier removal on the gear sheet, custom skill removal, modifiers removed from an item on a character and from a World Item, a token actor's flag, and saving character, minion, rival, vehicle, weapon and specialization sheets.
* Fixes (Talent Automation):
  * No Time To Bleed and No Time to Die used up the maneuver before paying the Destiny Point, so with an empty Light pool the maneuver was lost for nothing. They now say the pool is empty first and spend nothing.
  * A Dodge used against an attack that Test of Mettle turned into a hit still earned Tactical Dodge, as if the attack had missed. The forced success now counts as a hit there, and for Low Blow and Persistent Targeting too.
  * Buying Blast in Spend Results with Powerful Blast posted a chat line that left out Powerful Blast's damage (9 where the option and Apply Blast said 11). The line now names the same figure. The damage Apply Blast deals was always right.
  * Master of Arms cleared its weapon mark at the end of the encounter with the deletion syntax Foundry 14 deprecates (removed in Foundry 16). It now uses the system's own deletion helper.
* Fixes (Special Ammo, with FFG Star Wars Enhancements 3.0.5):
  * Ammo that is a weapon itself (a dart, a missile) added its own Limited Ammo to the launcher's: a Snakebite Rifle with Limited Ammo 4 showed Limited Ammo 5 once a Poison Dart was loaded. Ammo no longer brings Limited Ammo, since the module counts the rounds itself.

`5.0.18`
* Fixes (Special Ammo):
  * Gear ticked "Can Be Used As Ammo" gave its carrier nothing whenever FFG Star Wars Enhancements was active, even with its Special Ammo setting switched off, when nothing fires it either: its modifiers were simply lost. It now counts as ammo only while Special Ammo is on, and as ordinary gear otherwise. Switching the setting refreshes the characters carrying such gear at once.
  * Checked: other gear (Rene's Cigar Box Tool, say) still gives its modifiers to the character's skills, and the Crafting Wizard's pool and roll use them.
  * Overpowered's Free Attack on a Two-Weapon Combat attack kept the second weapon's special ammo bonuses even when that ammo had run dry since, while the card said it was out of ammo. The second weapon's ammo is now checked again, like the first weapon's.
* Fixes:
  * A reroll (Reroll, Escalate, Destiny Reroll, Talent Reroll) or a Free Attack dropped Sorry About the Mess: the weapon's Critical rating went back up. The reroll keeps the lower rating, on both weapons of a Two-Weapon Combat attack.
  * A reroll's card forgot what the original attack card recorded. The chat menu's Reroll and Escalate, Destiny Reroll and Overpowered's Free Attack kept none of it, and Talent Reroll and Caretaker's Reroll Dice only the targets, Auto-fire and Called Shot. So Apply Damage, Apply Crit, Apply Blast and Spend Results used whatever was targeted at the click (or asked), declared Auto-fire and a Called Shot were forgotten, Apply Crit left out Finish the Fight (Improved)'s and Hunter's bonus, and the spends that depend on a ticked talent option (Merciful Shot (Improved), Sarlacc Sweep, Exceed Specifications' item) were not offered. Every reroll now keeps them. What belongs to the old card alone stays with it: its Spend Results record, Blast already applied, and Caretaker's one-off reroll.

`5.0.17`
* Fixes (Special Ammo, with FFG Star Wars Enhancements 3.0.4):
  * A skill-specific modifier on weapon ammo (Skill Boost: Ranged (Light) on a missile, say) was counted twice when the weapon firing it attacked: once from the ammo itself, which is equipped and gives it to the character anyway, and again from the ammo. Weapon ammo now leaves skill-specific modifiers to its own effects. Gear ammo still brings them, since its effects are switched off.
  * Overpowered's Free Attack spent no round of special ammo, since it is built like a reroll. It is a new attack: it now spends a round, and with the ammo empty it gets none of the ammo's bonuses.
  * Two-Weapon Combat with both weapons on the same ammo and one round left gave both weapons the ammo's bonuses, while only one round was there to spend. The second weapon now gets the ammo only when a round is left for it as well.

`5.0.16`
* Fixes (with FFG Star Wars Enhancements 3.0.4's Special Ammo):
  * A quality on special ammo did nothing for the weapon firing it: Superior's extra damage and advantage, Accurate's boost, Pierce and the rest were only shown as labels on the chat card. The loaded ammo now acts on the attack like a quality installed on the weapon: its dice go into the roll dialog's pool, its damage and Critical changes and its qualities go onto the weapon card, and Apply Damage, Apply Crit, Apply Blast and Spend Results use them. This works for gear ammo (magazines, special rounds) and weapon ammo (missiles, grenades). Gear ammo brings its own modifiers and its qualities; weapon ammo brings its qualities, not its own damage. Ammo that is out of rounds adds nothing.
  * A quality on gear ammo applied to every check the carrier made while the ammo was equipped: Accurate added a boost and Superior an advantage to Charm, Perception and everything else. Gear flagged as ammo no longer gives its carrier anything; its modifiers belong to the weapon that fires it.
  * Rerolling a weapon attack (Reroll, Destiny Reroll, Talent Reroll) spent another round of its special ammo. The reroll is the same shot: it keeps the ammo's bonuses and spends nothing.
  * Two-Weapon Combat: the second weapon now uses its own special ammo. Its damage, Critical and qualities act on the second weapon's hits (the card's second weapon, Apply Damage and Apply Crit), and a round of it is spent with the attack; the chat card shows each weapon's ammo. Its dice stay out of the combined check, as the second weapon's own qualities always have.
  * Rerolling a Two-Weapon Combat attack dropped the second weapon. The reroll keeps it.

`5.0.15`
* Fixes:
  * Armour that was not being worn could still add soak (or anything else) to its owner. An attachment's effects are copied onto the armour as they were on the dropped attachment, and the equip toggle left the effects of modifications that are not installed alone instead of switching them off - so a Superior Armor Customization whose Superior (Armor) modification was never ticked kept adding +1 soak from armour in the bag, whatever was equipped. Equipping or unequipping now switches such effects off, a dropped attachment's effects follow the armour's equip state at once, and the update repairs existing characters once (also `game.ffg.repairUninstalledModEffects()`). An attachment's modification only applies once it is ticked as installed, as the armour's own soak already showed.
  * Equipping or unequipping armour overwrote the encumbrance change of its other effects (the Superior quality's -1) with the armour's whole weight. Character encumbrance is counted from the items, so the total was not affected; the stored value is now left alone.

`5.0.14`
* Fixes:
  * The roll dialog's weapon qualities panel (the Auto-fire tick box and the Cumbersome, Prepare, Slow-Firing, Limited Ammo and Linked notes) never appeared for a character who was offered a talent option in the same dialog, such as Steady Nerves (Improved). An Auto-fire weapon could then not be fired with Auto-fire declared, and Cumbersome's extra difficulty showed with nothing to explain it. The panel now appears alongside the Talents panel.

`5.0.13`
* Fixes:
  * Add Improvised Weapon (5.0.12 follow-up): with a quality picked, Add to Sheet was switched off but the Space Opera theme draws a switched-off button exactly like a working one, so clicking it seemed to do nothing and no weapon was added. The dialog now shows only the button that applies: Add to Sheet while the Quality is None, Roll Anything Can Kill once a quality is picked.
  * The Fashion Weapon button on an Anything Can Kill check could stop responding when the card was redrawn after it appeared (more likely on a slow connection), so the weapon and its qualities were never added. It is now handled for the whole page like the Apply Damage buttons, and a second click while its window is open no longer opens another.

`5.0.12`
* Talent Automation: **Caretaker** (homebrew; a talent or an ability item of that name, as P.N.C.A.'s PNCA Model species gives it). A character with it who healed a patient's wounds or strain with Medicine this encounter may treat that patient again, past the once-per-encounter limit, as often as they like in combat and once more per encounter out of combat (no running combat with either of them in it; the attempt uses it up even when it fails). A repeat rolls at the usual difficulty but heals no wounds: advantage restores strain, and Physician's extra strain still applies on a success (Surgeon does not). A repeat with a success puts a Caretaker: Reroll 2 Dice status on the patient, used up by their next check like the other one-time statuses. That check's card gets a Reroll Dice button: the roller (or the GM) picks up to two of its Ability, Proficiency and Boost dice, only those are rolled again, and the check is posted as a new card marked as a Talent Reroll, replacing the old one. Several successful repeats before that check still give one reroll. "Healed" means a treatment by that character that restored at least one wound or strain; a treatment that healed nothing does not unlock repeats, and the GM can still allow a normal extra treatment as before.
* Fixes:
  * Add Improvised Weapon: with Anything Can Kill, a quality picked in the dialog was thrown away when Add to Sheet was pressed, so the weapon came out with no quality and no warning. The Quality list now starts at None (plain weapon); picking a quality switches Add to Sheet off and Roll Anything Can Kill on, and a line under the list says the quality only comes from the Survival check. Qualities can still be dragged onto any improvised weapon's sheet afterwards.
  * A status put on (or taken off) a character while their roll dialog was already open - the GM granting Advantage (Next Check) as the player is about to roll - never reached the dice, yet the Roll button used it up. The open dialog now follows the character: the status's dice are added to (or taken out of) the pool at once, and dice adjusted by hand in the dialog are kept. The same goes for any change to the rolled skill's modifiers, such as a talent or item effect toggled meanwhile. The dialog stops following the character once Roll is pressed, so the roll using the status up cannot take its dice back out.
  * A Force power's own roll (Force dice only) no longer uses up the one-time statuses (Boost, Setback, Advantage... Next Check): none of their dice could apply to it, so they now wait for the next check.
  * Crew rolls from a vehicle (a gunner's attack, the pilot's and other crew roles' checks) left out the crew member's Upgrade (Next Check) / Upgrade (This Combat) statuses, and the roll still used the Next Check one up. Their upgrades now reach the pool. Upgrades from the crew member's talents and gear are still left out of these rolls, as before.

`5.0.11`
* New table tool, Flyn's Echo (house rule; Configure Settings → Table Tools, on by default). Starting a session - Request Destiny Roll, or the destiny tracker's Start New Session - rolls 1d10 and compares it to the Force Presence of every player character with a Force rating. A light side majority above the roll gives Flyn's Echo (Light), a dark side majority below the roll Flyn's Echo (Dark), and no majority, or a majority equal to the roll, both; anyone else gets no echo this session. A chat card shows the roll and each character's result. The echo adds its pip to the character's first Force power check, or skill check combined with one, in each encounter, and comes back when the encounter ends, until the next session rolls again.
* The Flyn's Echo (Light) / (Dark) statuses now wait for a check that includes Force dice. Before, they added their pip to every skill (where it did nothing without Force dice), never reached a Force power check rolled from the power itself, and were used up by whatever check came next. The roll dialog now shows the pip only on a pool with Force dice, and only that roll uses the status up. A status toggled on before this update still works the old way until it is used.
* New in the destiny tracker's menu (GM): End Encounter, for an encounter that is not a combat. It does what the end of a combat does: once-per-encounter talents can be used again, Flyn's Echo comes back, strain recovery and Medicine are available again, and the card for strain recovery is posted. The Character Pilot's End Encounter button does the same.
* New table tool, Improvised Weapons (Configure Settings → Table Tools, on by default). The weapon list on character, nemesis, rival and minion sheets (and the Adversary Sheet) has a new bottle button, Add Improvised Weapon: pick Small, Medium or Large from Table 6-5 (and a name, if you like) and it goes on the sheet carried and equipped as a Melee weapon that adds Brawn: +1 / +2 / +3 damage, Crit 5, Engaged, encumbrance 1 / 3 / 4, with Cumbersome 2 on Medium and Cumbersome 4 on Large (worked out against Brawn as for any weapon). Every check with it gets one automatic threat. When an attack with it ends with a despair or two threat, a chat line says it broke: its row is struck through with a red mark, and it can no longer be rolled or picked as a second weapon. Click the mark to discard it, or to call it usable again (a GM ruling, a reroll). Large weapons' two hands are not enforced, as with two-weapon combat.
  * Pit Fighter talents: **Creative Killer** lowers improvised weapons' Critical rating by 2 (to 1 at least), and **Creative Killer (Improved)** adds 2 to their damage, both shown on the sheet. With Creative Killer (Improved) there is no automatic threat and the weapon no longer breaks on its own: Spend Results offers the GM Break (weapon) for 2 threat or a despair. **Killer Instincts** gives improvised and Brawl attacks Pierce equal to the character's Survival ranks; the roll dialog says so, and it goes on the attack like an Attack Boost, so the card, Apply Damage and Apply Blast use it. It also reaches an improvised or Brawl second weapon of a two-weapon attack (Attack Boosts themselves still change the primary weapon only). **Anything Can Kill (Improved)** is a tick box in the roll dialog that adds a proficiency die and destroys the weapon once the check is made (also when the GM ticks it and sends the pool to the player). With **Anything Can Kill**, the add dialog can roll the talent's Average Survival check instead, with Disorient 3, Ensnare 2 or Vicious 2 picked beforehand; on a success the card gets a Fashion Weapon button (it follows a Destiny Reroll and a bond invoked on the check), where every 3 advantage buys another of the three qualities and each triumph spent lowers the Critical rating by 1. Once per round is not tracked.
  * The talents also count for weapons named "(Improvised)", such as the Entrenching Tool (Improvised), which keep their own rules for threat and breaking.
* Spend Results, out of combat: a boost, setback or upgrade passed on to an ally now has somewhere to go. Outside a fight the ally list holds only the tokens on the scene, which was often nobody but the roller. The ally dropdown now starts with Next character to roll (the default), and Add a boost to the next allied character's check always means that out of combat. The dice then wait for the next check made by a character on the roller's side, the roller excluded: players' characters for a player's roll, the GM's characters for an NPC's. That character's roll dialog shows them in a green note above the pool and adds them, and rolling uses them up. If they cannot be handed over (no GM online, or another character rolled with them first) the roll goes ahead without them and says so. Dice nobody rolled are cleared when a new session starts (Request Destiny Roll, or the destiny tracker's Start New Session, which now shows whenever Spend Results is on). Picking a token from the list still gives it the usual Next Check status. Needs a GM online, like other spends that touch someone else's character.
* Spend Results: one check can pass on at most two boosts from the table (Add a boost to the next allied character's check and Add a boost to any allied character's next check together). Both rows show the count, for example 1/2, and are greyed out once two have been spent.
* New table tool, Talent Automation (Configure Settings → Table Tools, on by default), for talents the system can now apply by itself. Talents are matched by name, from specialization trees and talent items alike.
  * **Exploit Weakness**: +2 boost on attacks against targets that are Disoriented, Immobilized, prone, poisoned, Staggered or incapacitated (Defeated, unconscious, paralyzed, asleep, or past their wound or strain threshold). **Design Flaw**: +1 advantage per rank on personal weapon attacks against droids. Both need Situational Attack Modifiers on too, count only when every target qualifies, and are listed in the roll dialog's notice. Any prone target counts; whether the target went prone on purpose is left to the table.
  * **Iron Body**: Brawl weapons' Critical rating is 1 lower per rank (to 1 at least), shown on the sheet like Creative Killer.
  * **Master Grenadier**: Blast costs 1 advantage less on Spend Results (2 → 1 on a hit, 3 → 2 on a miss). **Powerful Blast**: Apply Blast starts at +1 damage per rank, and the Spend Results description counts it. Not on an Improvised Detonation device (its Blast already includes the talent) or a ram.
  * **Confidence**: a fear check rolled with Discipline is 1 difficulty easier per rank, before the dread upgrades it. The roll's flavour says so. Cool fear checks are unchanged.
  * **Rapid Reaction**: rolling initiative for one character with the talent adds a box to suffer strain (up to the talent's ranks) for that many successes; the strain is charged with the roll and the flavour says so. **Eyes and Ears Everywhere**: Streetwise is offered as an initiative skill; which places count is left to the GM.
  * **Signature Vehicle**: the talent's row on the character sheet has a ship button to choose the vehicle (any the user owns). An effect named after the character goes on that vehicle with Customized Cooling Unit (+2 system strain threshold per rank), Tuned Maneuvering Thrusters (+1 handling per rank), Signature Vehicle (Improved) (+1 top speed, never past 6) and Custom Loadout (+2 hard points). It follows the character's talents when they are bought or refunded, moves when another vehicle is chosen, and goes when the talent does. The Vehicle Pilot's Damage Control upgrades the character's Mechanics check on that vehicle once. The silhouette limits are not enforced.
  * **Roll dialog talent options**: a Talents panel in the roll dialog offers the talents that fit the check, as tick boxes or counters. Strain is charged when the check is rolled, and per-round / per-encounter limits use Talent Use Tracking (the GM can still pick a used one). Martial Grace (Brawl damage + Coordination), Martial Prowess (Melee → Athletics, Ranged → Coordination), Hidden Fangs (Skulduggery), Cunning Persona (Charm with Cunning), Merciful Shot (Stun Damage, +2 boost with a stun weapon), Intimidating (downgrade Coercion's difficulty; with no challenge die there is nothing to downgrade, so the counter stops at the challenge dice), Master of Shadows, Enough to Get By, Steady Nerves (Improved) (decrease or downgrade, to Average at least), Sidearm Diplomacy (needs a weapon on the sheet), Surgeon (Improved) (remove setback or add boost) and Exceed Specifications (+1 boost; Spend Results then offers to damage the item one step for 2 threat, or to Major for a despair). Skill swaps are exclusive, and a pool sent to a player keeps the choices.
  * **Defensive and attack talents** (Character Pilot, Talent Actions section): **Dodge** (out of turn, strain up to ranks: the next attack against the character this round upgraded as often), **Coordination Dodge** (a Destiny Point: the next attack against the character this round adds a failure per rank of Coordination), **Body Guard** (maneuver, once per round: an engaged ally's attackers upgraded once per strain until the guard's next turn starts; out of combat until the encounter ends), **Precise Aim** (maneuver, once per round: one target's defence lower by the strain suffered, used up by the character's next attack; needs defence dice on) and **Finish the Fight** (2 strain: +Resilience damage on every hit until the end of the next turn, as an Attack Boost; **Improved** adds +10 per Resilience to Critical Injury rolls through Apply Crit). The roll dialog's notice lists each one that applies.
  * On their own: **Tactical Dodge** (an attack made to miss with Dodge upgrades the defender's next attack against that attacker as often), **Low Blow** (an attack with the Aim maneuver's boost: the target suffers 1 strain + ranks on a hit), **Hot Swap** (+1 boost per rank for a weapon not yet used this encounter, after another one was), **Nobody's Fool** (charm, coercion and deception checks against the character upgraded once per rank) and **Strong Arm** (thrown weapons - grenades, or a Ranged weapon whose name or description says thrown - one range band further).
  * **Assassinate**: a Spend Results option (1 advantage) on an attack on a minion group once its Critical has been bought: another member is defeated. **Precision Strike**: a button on the Critical Injury card of a Melee or Brawl attack swaps the applied injury for an Easy one (1 strain); **Improved** offers Average or easier instead (2 strain, once per round).
  * **Talent checks**, rolled from the Pilot's Talent Actions; the card gets an Apply button on a success: **Master of Arms** (Hard Mechanics, once per encounter: a rated quality other than Breach, Concussive or Linked on a weapon within engaged range +2 until the encounter ends; Spend Results offers **Improved**'s extra action for 2 advantage or a triumph, once per encounter, and the GM's despair, after which the weapon is Major damaged when the encounter ends), **Stim Application** (Average Medicine: an engaged ally +1 to a characteristic for the encounter and 4 strain; **Improved** Hard and 1 strain; **Supreme** a second characteristic with a triumph), **Negative Reinforcement** (Hard Coercion or Leadership: up to Willpower characters suffer 1 strain, allies add an advantage to their next check, foes a threat), **Veiled Threats** (Hard Coercion or Deception: up to Cunning foes within medium range have their next check upgraded; with a triumph one of them for the encounter), **Know Their Weakness** (once per session, Hard Perception on a target within short range: the character's social checks against it are downgraded once per rank for the session), **Dirty Secrets** (once per session, Hard Knowledge (Society): a failure on the target's social checks for the encounter, and a threat for every 2 advantage) and **Do No Harm** (once per session, Hard Cool: attacks on the character are refused, or confirmed by the GM, until the encounter ends or the character makes a combat check).
  * Pilot buttons without a check: **A Step Ahead** (once per session, 2 strain: Cunning +1 for the encounter), **Of Many Faces** (once per session: an unranked skill +2 ranks, or two +1, until the next session) and **Directive** (maneuver, once per round: strain up to ranks, an allied droid within short range upgrades its next check as often; **Improved**, once per encounter: one more droid per rank, out to medium range).
  * **Eye for Detail**: a button on a successful Mechanics or Computers check turns successes into advantage for a strain each, up to ranks. **Willbreaker**: Spend Results on melee attacks and Coercion checks, 3 advantage or a triumph for the target's Willpower -1 for the encounter (to 1), another triumph for -2; **Improved** (once per encounter, a Destiny Point) incapacitates a minion, rival or nemesis already at 1.
  * **More roll dialog options**, for talents in the talent compendium:
    * Characteristic swaps: **Force of Will**, **Quick Fix**, **Stroke of Genius** and **Works Like A Charm** (once per session, any check), **Finesse** (Brawl and Melee with Agility), **Renegade Form** (Melee with a characteristic picked in the panel), **Studious Plotting** (Intellect for Streetwise and Survival), **Imposing Leader** and **Righteous Anger** (2 strain, Leadership with Willpower), **Suave And Sophisticated** (2 strain, Deception with Presence), **Sly As A Tooka** (once per encounter, Charm and Negotiation with Cunning) and **Wise Warrior** (a Destiny Point, any characteristic for a combat check).
    * Skill swaps: **Need to Know** (once per encounter, Leadership with Deception and Presence), **Voice of Reason** (once per encounter, Leadership or Negotiation with a Knowledge skill and Presence), **Tactical Planning** (once per session, Knowledge (Warfare) for any check), **Talk the Talk** (a Destiny Point, Knowledge checks with Knowledge (Society) or Streetwise), **Hotwire** (Mechanics with Skulduggery), **Natural Camouflage** (2 strain, Stealth with Survival) and **Natural Remedy** (Medicine with Survival, the difficulty increased once).
    * The Master talents (2 strain, once per round, one difficulty die less): **Master Doctor**, **Master Leader**, **Master Slicer**, **Master Artisan**, **Master Starhopper**, **Master Cyberneticist**, **Master of Dealing** and **Spymaster**. The last three are offered on every check of their skills and say when they count.
    * Dice for strain or a Destiny Point: **Frenzied Attack**, **Jack of All Trades** (up to the gap between its ranks and the skill's), **Quick Study** (unranked skills), **Gang Up** (up to the allies within short range, Cunning at most) and **Gang Up (Improved)** (a boost per ally who attacked the target this round, entered by hand), **Trigger Discipline**, **Idealist**, **Escape Clause**, **Make An Offer...**, **Subject Matter Expert**, **Touch of Fate**, **Sense Danger**, **Vaapad Control** (a downgrade per light side Destiny Point), **Falling Avalanche** (+Brawn damage as an Attack Boost) and **More Machine Than Man (Improved)** (up to half the installed cybernetics). **Raise the Stakes** and **Showboat** change the result once it is rolled: Raise the Stakes adds advantage equal to the difficulty dice on a success (and with **Improved** doubles triumph and despair), Showboat a triumph on a success or a despair on a failure. A reroll does not keep what they added.
    * Tick boxes for what the table judges: **Opportunist**, **Retribution**, **Master of None** (once per round) and **Sincerest Flattery** (once per encounter).
    * A Destiny Point option can only be ticked while the pool has a point to spend, and is paid when the check is rolled.
  * On their own: **Point Blank** (+1 damage per rank to every hit of a Ranged (Light / Heavy) attack when every target is engaged or at short range), **Prey on the Weak** (+1 damage per rank to every hit when every target is Disoriented), **Persistent Targeting** (a boost against a target the character has hit this encounter; with **Improved**, allies within short range of the character get it too) and **Multiple Opponents** (a boost on Brawl and Melee checks while engaged with two or more enemies).
  * **Talent Reroll** on the roll card's right-click menu, listing only the talents the roller has that fit the check: the **Natural** talents (Natural Brawler, Natural Marksman and the rest, once per session, by skill; Natural Mystic for a check with Force dice), **Something to Prove** (a failed check, 4 strain, healed if the reroll succeeds), **Quick Witted** (a failed Deception or Stealth check rerolled with Cool), **The Sum of All Knowledge** (a failed Knowledge check rerolled with another Knowledge skill, the difficulty increased twice) and **Inspiring Figure** (4 strain to an allied character with the talent within medium range, for a failed check). A talent already used this period is hidden from players; the GM can still use it. The old card is marked as replaced and no longer offers its results.
  * **Attack talents**:
    * Apply Damage has a Talents box for the Destiny Point damage talents, paid when the damage is applied and added to one hit: **Soft Spot** (+Cunning), **Targeted Blow** (+Agility), **Walk the Walk** (+Streetwise ranks, Brawl) and **There Are More Of Us** (+2 per ally who attacked this round, counted by hand). **Temple Training** is a roll dialog option instead (a Destiny Point, +Knowledge (Lore) ranks damage on a Melee attack).
    * Roll dialog options: **Stunning Blow** (Melee damage dealt as strain), **Hunter** (a tick box for a beast or animal: +1 boost per rank, and Critical Injuries +10 per rank when attacking) and **Sarlacc Sweep** (Melee, the difficulty increased once; Spend Results then offers the extra engaged target for 2 advantage, hit by targeting it and using Apply Damage again).
    * On their own: **One Shot, One Kill** (Pierce 2 per Aim maneuver taken), **Precise Aim (Improved)** (Pierce equal to Precise Aim's ranks on the character's attacks for the rest of the round after a Precise Aim, not on Gunnery or ship weapons) and **Juyo Savagery** (Critical Injuries from Melee, Brawl and Lightsaber attacks +5 per dark side Destiny Point).
    * Pilot buttons: **Where It Hurts** (maneuver, once per encounter: strain up to Perception ranks, the character's attacks at one target within long range gain that much Pierce until the encounter ends) and **To the Death!** (once per session: strain up to Willpower, Critical Injuries the character deals and suffers +10 per strain until the encounter ends).
    * Critical Injuries: **Tenacious** raises the cost of a Critical on the character by 1 per rank and lowers the roll by 10 per rank. **Unstoppable** turns a result of 1 or less into no injury. The injury card offers the injured character **Juggernaut** (a Destiny Point: the result lowered by 10 per Resilience rank, to 1 at least) and **Survivor's Instincts** (once per session, a Destiny Point: roll again with the same modifier and choose which applies). **Precision Strike (Supreme)** (any Brawl weapon) and **One in a Million** (any skill, Critical Injuries only) add a Hard option to the Precision Strike button (3 strain, once per session).
    * New Talents section in Spend Results: **Feint** (a missed Melee attack: the target's next attack at the character upgraded once per rank), **Sum Djem** (disarm, posted as a note), **Knockdown** and **Push Aside** (prone), **Suppressing Fire** and **Improved** (a missed attack, from the roller or an ally within short range, once per round each: strain, and with Improved the target and foes within short range of it upgrade their next check), **Nowhere is Safe** (the target's defence lower by Perception ranks until the end of the attacker's next turn), **Selective Detonation** and **Master Demolitionist** (Blast: Apply Blast says how many targets may be unticked, and reaches everyone within short range of the target), **Merciful Shot (Improved)** (a Ranged (Light / Heavy) attack with Merciful Shot's stun damage: stagger or immobilize for 1 round), **Stunning Blow (Improved)** (stagger, 1 round per triumph), **Heavy Hitter** (Breach 1 added to the attack, once per session), **Fearsome (Improved)** (on Coercion, and on a fear check caused by a character with the talent), **Most Impressive** (an advantage on the next check of up to Presence allies within short range), **Learning Opportunity** (a failed check: the next one upgraded once per round), **Good Cop** (an ally's next check upgraded once per rank), **Physician (Improved)** (the patient adds advantage to their next check, once per encounter) and **Skilled Orator** (posted as a note, once per round).
    * **Overkill**: when Apply Damage takes a foe past its wound threshold, the attacker may suffer 2 strain to put a hit on another foe engaged with it (within short range for a ranged attack): the damage that got through the first target's soak, soaked again by the second foe.
  * **Talent checks and maneuvers** from the Pilot's Talent Actions, mostly for NPCs. Each leaves a marker that lasts as long as the talent says (until the end of a turn, until a character's next turn, a round, the encounter) and the roll dialog reads it:
    * Checks, applied from the card: **Inspiring Rhetoric** / **Scathing Tirade** (strain healed or dealt, shared out per success and advantage; Improved: a boost or setback for rounds equal to Leadership / Coercion ranks; Supreme: as a maneuver for 1 strain), **Field Commander** (a notice), **Inspiring Leadership**, **Sage Advice**, **Stern Mentor**, **One For All**, **Stand Firm!**, **Trust the Captain**, **Valuable Facts** (a triumph tick box in the ally's roll dialog), **Saw it Coming** (2 threat on attacks at the character and allies within short range until its next turn), **Pin**, **Terrify** (Force points from light or dark pips; the wrong side's cost charged as on the card's Use Force Points), **Target Acquired**, **Reach For the Sky** (1 strain charged whenever a marked character takes a maneuver in the Pilot), **Know Your Prey**, **Hunter's Quarry** (Improved: as a maneuver), **Honorbound**, **Ultimatum**, **Penance**, **Subterfuge**, **Fearless Diversion** (attacking someone else costs the foe 3 strain, charged at the roll), **Makashi Flourish** and **Hard Headed** (Improved too).
    * Maneuvers and incidentals: **Side Step** (ranged attacks upgraded until the character's next turn), **True Aim**, **Intense Focus**, **Empty The Self**, **Eye of the Storm** (Blast) and **Saber Swarm** (Linked) on the next attack this turn, **Rain of Death** (no Auto-fire difficulty this turn), **Sniper Shot**, **Heroic Charge** (Improved), **No Time To Bleed**, **No Time to Die**, **Mind Over Matter**, **Intense Presence**, **Flows Through All Things**, **Toughened (Improved)**, **Ichor Transfusion**, and **Heroic Fortitude** / **Mental Fortress** / **Steely Nerves** (the Critical Injuries' dice and characteristic losses left out of those checks for the encounter).
    * On their own: **Moving Target** and **Got You Covered** (ranged defence, read as setbacks), **Tactical Evasion** (counts the move maneuvers taken in the Pilot this round).
  * **Defender talents**:
    * Pilot buttons: **Personal Body Guard**, **Unnatural Reflexes** (a Destiny Point: the next attack this round upgraded once per Vigilance rank), **Test of Mettle** (the next attack at the character succeeds with one success; the character's next melee attack at that foe adds a triumph) and **Lighten the Mood** (end-of-encounter recovery: allies' recovery checks add successes; it counts as the character's own recovery).
    * Spend Results options on a foe's roll: **Overbalance**, **Unarmed Parry (Improved)**, **Rebuke** (once per turn), **Side Step (Improved)** (a hit back with a ranged weapon), **Twisted Words** and **Respond In Kind**.
    * Apply Damage: **Heroic Resilience** and **Stronger Than Flesh (Supreme)** add soak for a Destiny Point, **Hold Together** turns a vehicle's damage into system strain. After the damage, a card offers **Mind Bleed**, **Martyrdom** (a despair added to the attack's stored roll) and **Return Fire!**. The Critical Injury card offers **Stronger Than Flesh** (Improved: Hard and Daunting injuries too), **Savage Response** and **Return Fire!**. The hits of Side Step (Improved), Savage Response and Return Fire! count the weapon's Pierce and Breach, with Apply Damage's scale rules.
    * **Lateral Thinking** is a Talent Reroll entry for the target of a successful check (a Destiny Point, none against a droid).
    * Initiative: **Get The Drop** and **On The Lookout** tick boxes in the initiative dialog (allies' successes wait on them until they roll), **Ready for Anything** removes setbacks, **Know the Enemy** and **Hyperspace Assault** offer Knowledge (Warfare) / (Science).
    * Recovery: **Hard-Boiled** (advantage heals wounds on the strain recovery check), **Iron Soul** (the end of an encounter heals all strain at 2 encumbrance or less), **Knowledgeable Healing** (a Destiny Point after Medicine heals an ally's wounds).
    * Vehicles: a Talents section in the Vehicle Pilot for the crew's **Full Throttle** (Improved / Supreme), **Push the Specs**, **Koiogran Turn**, **Mustafar Special**, **Fire Control** (until the beginning of the crew member's next turn; the vessel's when that character has no turn of their own) and **Offensive Driving**; **High-G Training** takes system strain as the pilot's strain (the Vehicle Pilot's maneuvers and Offensive Driving); **Tricky Target** counts the piloted vessel's silhouette 1 lower against ship weapons. A vessel's pilot is whoever holds a crew role that flies with its handling, whatever the world named it ("Driver / Pilot"), as the Vehicle Pilot reads it.
  * Talents the Pilot runs leave its Limited Talents list. Their encounter effects end when the Encounter Recovery counter moves (or a combat ends with Encounter Recovery and Medicine off), their session effects with a new session.
* The destiny tracker's reset entry is now Start New Session. Once-per-session talents now reset with a new session even when Bond Invocations and Destiny Rerolls are both switched off, and the end of a combat now starts a new encounter even when strain recovery and Medicine are switched off, so once-per-encounter talents come back and fear check penalties and Ion shutdowns end with it, as they already did with either switched on.
* Fixes: a vehicle's piloting checks now roll the pilot's Piloting (Planetary) skill, or Piloting (Space) for a space vehicle, with any skill list: the Vehicle Pilot's Ram and Gain the Advantage, the vehicle sheet's crew Pilot check and its dice preview. With anything but the stock Star Wars skill list (such as GOCK) they looked for "Driving" or "Piloting" instead, found neither, and silently rolled only the vehicle's handling with none of the pilot's dice. The skill is matched by key or by name, so "Piloting: Planetary", "Piloting-Planetary" and "Piloting (Planetary)" all count; Driving / Piloting are used only for a pilot who has neither.

`5.0.10`
* Vehicle weapons and vehicle attachments can no longer be dragged onto characters, rivals, nemeses or minions from the Items directory, a compendium or an Items folder (dragging one from another sheet was already refused). Before, the drop went through: the character sheet has no list for vehicle weapons, so the weapon never appeared and could not be deleted, yet its weight still counted towards the character's encumbrance. Vehicle weapons and attachments now never count towards a non-vehicle's encumbrance, so the ones already stuck on a character stop weighing anything at once. An actor on the Adversary Sheet, which does list vehicle weapons and attachments, can still have them.
* Attack Boosts (roll dialog): the quality to add is now picked from a short list of the ones a talent or attachment actually adds to a single attack - Blast, Breach, Burn, Concussive, Disorient, Ensnare, Guided, Ion, Knockdown, Linked, Pierce, Stun, Sunder, Tractor and Vicious - instead of a box suggesting every quality and Item Modifier. Ion, Knockdown and Sunder have no rank, so their rank box is hidden. Accurate and Inaccurate are gone with the rest of the list, and so is the Critical Injury Roll field: Vicious, added as a quality, is what raises that roll, and Apply Crit fills it in. An attack rolled earlier with another quality keeps it; a Critical Injury Roll bonus entered on an earlier attack is no longer added.
* Apply Crit now fills in Lethal Blows: the Critical Injury roller opens with the attacker's Lethal Blows ranks (+10 each), counted from every specialization tree and talent the attacker has. It used to start at 0 and had to be typed in. Not on a vehicle's Critical Hit, which Lethal Blows does not affect. The roller's note that its modifiers are "not detected automatically" now says Apply Crit fills in what it can find.

* New table tool, Two-Weapon Combat (Configure Settings → Table Tools, on by default): a weapon attack's roll dialog has a Second Weapon dropdown listing the character's other weapons. Picking one turns the attack into the rulebooks' combined check: the pool uses the lower skill and the lower characteristic of the two weapons, and the difficulty is the harder of the two checks +1 when both weapons use the same skill or +2 when they don't. The card shows the second weapon's damage and Critical. On Spend Results, the second weapon hits for 2 advantage or a triumph (1 advantage when both weapons have Paired Weapons); after that its Critical rating and qualities, Linked included, can be triggered as well. Apply Damage and Apply Crit ask which weapon's hits or Critical to apply and use that weapon's damage, Pierce and Vicious; Apply Damage also remembers how many of each weapon's hits it has applied. The second weapon uses a round of ammunition too. Gunslinger talents: Guns Blazing is a tick box (2 strain, no extra difficulty with two Ranged (Light) weapons); with Spitfire, Apply Damage says an additional hit may go to another target and warns when that target is out of the weapon's range; Guns Blazing (Improved) is a Spend Results option (4 advantage or a triumph, once per encounter) for an extra primary-weapon hit on a different enemy. A pool the GM sends to a player keeps its second weapon. Attack Boosts still change the primary weapon only.

* Quick Strike, Sorry About the Mess and Shoot First are automated (with Situational Attack Modifiers on). Against targets that have not acted yet this encounter, Quick Strike adds its boost dice to the attack when the roll dialog opens, and Sorry About the Mess lowers the weapon's Critical rating by 1 (to a minimum of 1) for that attack. With two weapons, it lowers both. The card says so, and Spend Results and Apply Crit use the lower rating. A target counts as having acted once it has claimed an initiative slot this encounter (or its turn has come up, without slots); outside combat, and for a token not in the combat, nobody has acted yet. When the targets have acted, a character with Shoot First gets a tick box that counts them as not having acted for the attack. The Destiny Point is still paid by hand. A pool sent to a player keeps what was decided when it was sent.

* Blast is applied from the attack card (Weapon Quality Automation): once Blast is activated on Spend Results, an Apply Blast button lists everyone it reaches - on a hit, every token engaged with the target, for the Blast rating plus the attack's successes; on a miss (3 advantage), the target as well, for the Blast rating alone - and deals it to the ticked ones at once, each with its own soak, Pierce and Breach included. A minion group (or a vehicle group) takes Blast per member, each member soaking it on its own: Blast 10 against four minions with soak 4 is 6 x 4 = 24. When the group was the attack's target and the attack hit, the member hit is left out. One card reports the results; the Damage Breakdown menu has the arithmetic.

* New table tool, Ion Rules (Configure Settings → Table Tools, on by default), for the table's "Ion and You" house rules. A hit with an Ion weapon puts an Apply Ion button on the attack card. The hit alone is enough; the damage does not have to get through.
  * Characters and NPCs: the dialog numbers the target's equipped weapons, armour, gear and cybernetics, and either rolls for one or takes the one a Called Shot aimed at. The target then makes a check, or that item shuts down: Resilience for a cybernetic, Mechanics for anything else, or Computers (Sysops) for a character with the new Ion Hardened Sheet Option (Computers on the standard skill list, which has no Sysops). The check starts Hard and gets one harder each time the character resists. Past Formidable, each further success upgrades it instead. It goes back to Hard when something is shut down, and when a new session starts (the same session the Destiny Point house rules count by). A player character's owner gets a roll request; anyone else is rolled at once.
  * The result card has buttons for a Despair: on a success, upgrade the next Ion check (that one only) and take 3 strain; on a failure, shut down another item, rolled for the same way.
  * A shut-down item stops giving its modifiers (armour loses its soak and defence, a cybernetic its bonuses), and a shut-down weapon cannot be rolled or picked as a second weapon. Its sheet row gets a blue bolt. The item comes back when the encounter ends, or after a Hard Mechanics check from the bolt or the card's Repair button, made by any character you own. The GM can also restore it without a check.
  * Items with the new Ion Resistant Sheet Option can still be rolled for, but then nothing happens.
  * Droid (Antique) targets also take an automatic Critical Injury. If the hit triggers a Critical Injury anyway, that one gains +10 instead, and Apply Crit adds it.
  * Vehicles suffer the Component Hit Critical Hit on a random component from Age of Rebellion Table 7-10 (silhouette 4 or less) or 7-11 (silhouette 5 or more), or the component a Called Shot picked. The component is named on the crit. A personal-scale Ion weapon does this only once its damage has got through, which Apply Damage records on the card.
  * Called Shots: a weapon attack's roll dialog with exactly one target can aim at one of the target's wielded weapons or cybernetics, or one of a vehicle's components. That adds 2 setback for one Aim maneuver or 1 for two (Age of Rebellion p.215), and Apply Ion starts on what was aimed at.
* New in the Vehicle Pilot: Ram (house rule, Hitting Someone With a Vehicle). Target the one person or creature to hit and press Ram: the driver makes the vehicle's piloting check (Piloting or Driving, with its handling) at Average, and it faces the target like a melee attack, so Melee Defence, Adversary and Upgrade Incoming Melee Attacks apply. The card is a normal attack card. Damage is the vehicle's current speed x 5, +5 for every silhouette above 1, plus the successes. The ram has no Critical rating: only a triumph bought on Spend Results triggers a Critical. After a hit, the driver can instead forgo the damage: Apply Crit asks, and that Critical gets +10 per point of speed and +10 per silhouette above 1 (Lethal Blows still counts). Taking it warns Apply Damage, and applying the damage takes the option away. When the driver ticks that the vehicle is big enough to hit several targets or a minion group (ticked to start with against a minion group or at silhouette 3+), the ram has Blast equal to speed + silhouette, bought with advantage on Spend Results and dealt with Apply Blast as usual. On a hit the vehicle suffers system strain equal to the rammed target's silhouette (only that target, not the ones Blast reaches), unless its Armour is 2 or more. It is charged when the roll is made, so a reroll that turns a miss into a hit, or a pool sent to a player, does not charge it. Ramming is the pilot's action for the round and needs speed 1 or more. A warning shows when the target is not engaged with the vehicle. People and creatures only: a vehicle hitting another vehicle follows separate rules that are not automated, so Ram, Apply Damage, Apply Crit and Apply Blast refuse vehicles on a ram.

`5.0.9`
* Encounter Over card: with Chat Portrait enabled, the first character's portrait was pulled out of its row and shown above the card's title (Chat Portrait treats a chat card with a heading and a picture as an item card). The title is no longer the kind of heading Chat Portrait looks for, so every portrait stays in its row. Cards posted before this update still show the misplaced portrait.

`5.0.8`
* Attack Boosts in the roll dialog: rolling a weapon or ship weapon now has an Attack Boosts section under the upgrade buttons, for what a talent or attachment does to one attack only - extra damage, a lower (or higher) Critical rating, a bonus to the Critical Injury roll, and added qualities with ranks (the name box suggests every standard quality and every Item Modifier in the world and its compendiums). The weapon itself is never changed. The attack's chat card says what was boosted and where from, and its damage, Critical rating and quality list include the boosts; so do Apply Damage (Pierce, Breach), Apply Crit (Vicious, the Critical Injury bonus) and Spend Results (the Critical cost, the active qualities). An added quality's ranks stack with the weapon's own (Vicious 1 + 1 = Vicious 2). Accurate and Inaccurate add their boost / setback dice to the pool at once, and a skill swap keeps them. A Reroll or Escalate of the attack keeps its boosts.
* Sending a dice pool to a player from the roll dialog works again. For any roll made from a sheet (skills, weapons) the dialog just closed and no chat card appeared, because the message tried to store the sheet's whole internal state; it now sends only which actor, token and item the roll is for, and the player's button looks them up again. The pool itself also arrives intact (it was stored empty). Nothing is used up when the GM sends the pool - one-time statuses (Boost / Setback Next Check), ammo, At the Brink's strain - only when the player rolls it. When the player rolls a pool sent for an NPC they do not own, the active GM removes the NPC's one-time statuses, takes off its round of ammo and charges At the Brink's strain for the action (once per turn, as always; the player is told), instead of the player's client failing with permission errors or skipping the strain. Attack Boosts entered before sending go along with the pool.
* Roll dialog: with a talent tick box offered (Dynamic Fire, It's Personal), the weapon quality panel - the Auto-fire box and the Cumbersome, Prepare, Slow-Firing, Limited Ammo and Linked notes - was not shown at all. Both are shown now.
* Range Bands rings: during a combat the rings stayed where the token started moving until the whole round ended, so after moving and ending your turn they were still drawn around your old spot. The start point now belongs to the turn: when the turn passes, the rings go back to the token.

`5.0.7`
* Item descriptions: OggDude's `[BR]` line break showed as raw text wherever the bold tag `[B]` came right before or after it ("[BR] Models Include:"), and where it did work it also deleted the text that followed it up to the next tag. Paragraphs (`[P]`) and line breaks are now one even gap each, whatever the data set's file layout (they used to stack on top of the line breaks the importer writes, giving two- and three-line gaps). More than one blank line in a row is cut to one, and bold or italic text that runs over a line break ("[B][P]Models Include:[b]", "[B]Age of Rebellion[b]" split over two lines) is styled instead of showing its raw tags. A bold or italic tag that is never closed, closes nothing, or lacks its "]" ("[IScientist[i]") is repaired or dropped, so copies made before a data set fixes its typo read cleanly too.
* Item descriptions with the Space Opera UI module: bold phrases and dice symbols no longer sit in wide gaps (the module padded every element in a description by 5px on each side), and an item modifier's line under the description is no longer indented. The importer now writes those lines as `<div class="ffg-mod-line">`, without the trailing space.
* OggDude import, weapon damage: a weapon that adds to Brawn ("+5") stored the bonus as its damage AND as a +damage modifier, so it hit for Brawn + twice the bonus (the Arg'garok: Brawn + 10). The bonus is now stored once, as the damage. Also fixed:
  * Explosives with a per-extra-charge bonus (Detonite Charge: 15, +10 per extra charge) no longer add that bonus to every charge.
  * Thrown weapons (Ranged: Light) and knives on Survival with a "+N" damage now add Brawn; they used to get no Brawn at all.
  * Review Updates lists copies still holding the old +damage modifier as out of date (Modifiers) and removes it. A copy whose damage or modifier was edited by hand is kept as customized.
  * Many NPC melee weapons were copied before weapons had a damage characteristic: "adds Brawn" is ticked but the characteristic is blank, so they never added Brawn, and the doubled bonus was all that made up for it. Review Updates counts that blank characteristic as out of date too, so approving the row gives them the book damage, Brawn + the bonus (an EMF Pirate's Vibroknife: 2 before, 3 now). A weapon whose modifiers were edited by hand keeps its blank characteristic, so its damage stays as set.
* Review Updates: pick what each copy takes. Every change on a row (description, qualities, modifiers, stats, each tree box...) is a button: on, it is updated; click it to leave that part of the copy as it is. Customized parts are off unless you turn them on. Weapon and armour stat modifiers with an imported random key are now compared too; they were invisible to it before.
* Fear checks use a screaming-face icon (scene control, window, cards) instead of the ghost, which also marks unconstrained movement.

`5.0.6`
* Review Updates: each copy's row has a Compendium link next to its name. The name opens the copy as it is now; the link opens the compendium entry as the last import left it, so the two can be compared side by side. The compendium entry opens read-only, with every field locked (those other modules add too), because item sheets save on close and import compendiums are usually unlocked: an accidental edit there would be taken for an earlier version by the next import. The names in Entries the last import added open read-only for the same reason.

`5.0.5`
* Specialization, Force power and signature ability trees can be edited again: the pencil in the header unlocks the tree, so connections can be added and removed, Force power boxes combined and split, and signature ability links set. It had done nothing since the move to DataModels, which dropped the saved edit flag on every save. A line under the header says what edit mode does, including that a talent dropped on a specialization box replaces it.
  * The tree buttons act only on their own window. With two trees open, a click read the box from the first tree and changed the same box on both, and any other open tree not in edit mode blocked the connection buttons.
  * To change a tree on every character, edit its copy in the Items directory and use FFG Tree Sync's Sync Copies. Review Updates lists such hand-edited boxes as customized and keeps them.
* Buying a specialization or signature ability from the character sheet gives the Items directory copy of the same name when there is one, as buying a Force power already did, so a tree edited there also reaches characters who buy it later. Without one, the compendium entry is bought as before. If several Items directory entries share the name, the compendium entry is offered and the GM is told which names to tidy up. Dragging a tree from a compendium onto a sheet still copies the compendium entry.
  * Signature abilities used to find an Items directory copy only when it had kept the compendium entry's id.

`5.0.4`
* Review Updates: a copy whose modifier was edited by hand and is then set back to the compendium's (its "differ" row, or an override) applies the compendium's value again. The modifier was restored but its Active Effect kept applying the edited value, since the system never rewrites an effect that already has changes.
* Review Updates: copies in a batch that failed to save get the Retry Failed button too.
* An OggDude import that fails partway still records its run, so Review Updates lists the entries it added before failing.

`5.0.3`
* Review Updates: after an OggDude import, a window lists the copies the import left out of date, in the Items directory and on every character, NPC and vehicle, for the GM to approve. It opens when the import finishes (the importer's Review Copies After the Import box, on by default), from the importer's Review Copies button, or with `game.ffg.ImportReview.open()`.
  * Each copy is compared field by field with its compendium entry. A field that still holds what an earlier version of the entry held is out of date; one that holds something else was customized on the copy and is kept, unless its row's override is ticked. Rows are grouped by where the copy lives and say what changes: a rename, wording, tree connections and costs, modifiers, or stats. Copies that differ with no earlier version on record (customized, or copied before 5.0.3) are listed separately and are not ticked.
  * Updates are made in place: the same item, image and module data (Automated Animations included), purchased tree boxes and upgrades kept. A replaced modifier list gets its Active Effects rebuilt with the system's own code, so learned, equipped and duplicate-talent state stay right. A tree box that now holds a different talent takes that talent's name, text, link and modifiers, and a bought one is flagged in the list. Every update is checked once written; any that did not land is listed with a Retry button.
  * Weapon, armour and attachment qualities: replacing them rebuilds the effects that apply them (a quality kept is kept with its effect, a removed one loses its effect, a new one takes the compendium entry's). In a world with no Item Modifier compendiums the compendium cannot vouch for named qualities (Blast, Stun Setting...), since earlier imports dropped them from many entries: only the text-only "Unique Mod" entries are compared and updated, and a copy keeps its named qualities.
  * Covers talents, specializations, Force powers, signature abilities, weapons, armour, gear, attachments, item modifiers, careers, species, backgrounds, motivations and obligations. Never changed: quantity, equipped and carried state, installed attachments, ammunition and images.
  * Entries an import added are listed too: keep them, copy them into the Items directory, or delete them (an entry you had deleted from the compendium that came back).
* The OggDude importer:
  * Keeps the images set on compendium entries when it updates them; only a default icon is replaced (Keep Compendium Images box). Updating an entry used to reset its image to the data set's default.
  * Leaves out entries deleted from an import compendium, instead of adding them back (Skip Entries Deleted from the Compendiums box). Deletions are remembered from now on; Review Updates lists them and can forget one so the next import adds it back.
  * No longer strips named qualities. With no Item Modifier compendiums (WeaponMods, ArmorMods...) it cannot look them up, and an updated weapon, armour or attachment lost every named quality it had. It now keeps them and takes the data set's "Unique Mod" entries, and says how many entries it did this for.
  * Records what each changed entry held before, which is how Review Updates tells out-of-date copies from customized ones. Copies of entries changed before 5.0.3 have no such record and show as differing.
  * Delete Existing Compendiums is no longer ticked by default. It gives every entry a new id, brings back deleted entries, and leaves Review Updates nothing to compare against.

`5.0.2`
* NPC Generator: the Items directory is the source of truth in the item browser. An item that is both in World Items and in a compendium (same type and name, ignoring case, spacing and "..." against "…", or a World Item copied from that compendium entry) is listed once, as the World Item, instead of twice. A compendium entry with no World Item twin is still listed. A player who cannot see a World Item still gets the compendium's.

`5.0.1`
* Features:
  * Negative bonds can be invoked. A Stylish Relationship Tracker bond at a negative level grants what a positive bond of the same level grants (a level -3 bond is invoked as a level 3 one) and costs the same Destiny Point. The invoke dialog lists negative bonds below positive ones of the same level, with a red portrait border and a Negative tag, and the roll card shows the level as negative.
  * NPC Generator: a Generate NPC button in the Actors directory and the token controls (for anyone who may create actors; Configure Settings, Table Tools, to switch it off). One window builds a minion group, rival or nemesis:
    * Characteristics with pips or steppers, and Set All 1-4.
    * Wound threshold, strain threshold (nemesis) and soak worked out from the characteristics (minion Brawn + 2 per minion, rival Brawn + 10, nemesis Brawn + 12 and Willpower + 12, soak Brawn) until a number is typed in, plus melee and ranged defence and Force rating. Equipped armour's soak and defence are shown on top. A minion group has a group size, and the group's total wounds are shown.
    * Skills: a minion group ticks group skills (rolled at the group's size minus one, as the sheet does); a rival or nemesis sets ranks with pips (click the top pip again to lower it, right-click to clear). Each skill shows the dice pool it rolls. Skills can be filtered, or narrowed to the chosen ones.
    * An item browser over the world's items and every item compendium, with tabs for talents, Force powers, weapons, armour, gear and abilities. It can be searched, sorted by any column and filtered by source, weapon skill or talent activation. Each tab shows its stats in columns, so nothing has to be opened: a weapon's skill, damage (with this NPC's total for Brawn weapons), crit, range, encumbrance, hard points, price, rarity, qualities and the pool this NPC rolls it with; armour's defence and soak; a talent's activation and whether it is ranked or a Force talent; a Force power's minimum Force rating and cost. Clicking a row opens its description in place.
    * Picked items are added with + or a double-click, or dropped from the sidebar or a compendium. Equipment has a quantity and an equipped switch, and ranked talents have a rank.
    * Create makes the actor with its token set up as the system does (nemesis linked, all hostile, wound and strain bars), copies the items the way a drop on the sheet does, and opens the sheet. The window keeps its NPC until Reset.
  * The NPC Generator fixes two problems in imported items on the copies it makes. A weapon whose skill carries the data set's name ("Ranged: Light") where the skill list uses another key ("Ranged-Light") is given the list's key, or it would roll without the NPC's ranks. Imported armour whose built-in soak and defence effect holds zeroes gets the armour's real values, so the soak the generator shows is the soak the NPC has.
* Fixes:
  * Weapons stored with a skill name the skill list keys differently (OggDude imports and new weapons store "Ranged: Light" and "Ranged: Heavy"; the GOCK list keys them "Ranged-Light" and "Ranged-Heavy") rolled with no skill ranks and no characteristic: only the difficulty dice. A weapon dragged from the compendium onto a sheet did this, and so did adversaries' imported weapons. Rolls now look the skill up by name, and so does the Skill Damage bonus. Nothing stored is changed: existing weapons simply roll correctly.
  * The weapon and vehicle weapon sheets showed such a weapon's skill as the first skill in the list (Lore), and as the sheet saves when it is closed, opening and closing the weapon, or editing anything on it, replaced its real skill with Lore. The dropdown now shows the weapon's real skill and saves it unchanged. A skill name the list has no skill for (the data set's "Lightsaber (DO NOT USE)") is shown as its own option and kept as it is. Weapons that were already switched to Lore this way are not changed back automatically.
  * The OggDude weapon importer stores the active skill list's key for a weapon's skill ("Ranged-Light" rather than "Ranged: Light"), keeping the data set's name when the list has no such skill. This only applies to imports made from now on.

`5.0.0`
* Major version: no changes from 4.0.30. It rounds off the 4.0.x line (the table tools, the rulebook automation of 4.0.29, Medicine with Mechanics and the Rest choice of 4.0.30).

`4.0.30`
* Fixes:
  * A player could apply an adversary's attack to the adversary itself. On an attack by a minion, rival, nemesis or vehicle, Apply Damage and Apply Crit fell back to whatever the player had targeted when the card had not recorded a target, NPC included. On such an attack a player can now only apply it to a character they own: their target if it is theirs, then the token the attack was rolled against if it is theirs, then their selected token. With none, they are told to target or select their own character. The GM is unchanged, and so is a player's own attack (Apply Crit on whoever they hit).
* Features:
  * Medicine can be rolled with Mechanics, for droids and characters with Engineered Redundancies. The dialog has a Skill choice: a droid patient (a droid species, the Inorganic ability, an adversary's "Droid" ability, or anything named "Antique": the species, one of its abilities or an ability) is offered Mechanics, a character with Engineered Redundancies both, anyone else Medicine; a GM may use either, and is told when the choice is unusual. With Mechanics the difficulty is worked out the same way (no tool kit is +1), Machine Mender adds its ranks in wounds to a success as Surgeon does for Medicine, and Physician does not apply. Critical Injuries are treated the same way. The Medicine button now shows for a character who has Mechanics but no Medicine.
  * Rest asks how many wounds the character recovers: 1, as the rules have it, or 1d4 + ranks in Resilience (house rule), rolled in chat. It still resets the stimpack and repair patch counters and clears strain, and the chat line now shows the wounds before and after.

`4.0.29`
* New table tools from the Edge of the Empire, Age of Rebellion and Force and Destiny rulebooks (and Unlimited Power's Force duels). Each one can be switched off in Configure Settings, Table Tools.
* Features:
  * Situational Attack Modifiers: weapon attacks now pick up what the map shows. A ranged attack while an enemy is engaged with the attacker is +1 difficulty with Ranged (Light) and +2 with Ranged (Heavy); Gunnery cannot be used while engaged, and the roll dialog says so. A melee attack at a prone target gets a boost die and a ranged one a setback die; a prone attacker's melee attack gets a setback die. A target 2 or more silhouettes bigger than the attacker makes the attack one difficulty easier, 2 or more smaller one harder (a token's size stands in for silhouette, a vehicle uses its own). The roll dialog lists each modifier above the dice. Shooting at a target engaged with an ally is not upgraded (house ruling).
  * What changes the engaged penalty is honoured, by name from the data set: Unerring Shot removes it, the Panic Pistol and the Ascian Throwing Dagger ignore it, and a Forearm Grip makes Ranged (Heavy) +1 instead of +2. A new Engaged Penalty choice in a weapon's Sheet Options (Normal, Reduced by 1, None) covers any other weapon. Dynamic Fire is a tick box in the roll dialog (2 strain, the penalty reduced by 1) and It's Personal another (2 strain to fire Gunnery at an opponent engaged with the character, from Hard); their strain is charged when the roll is made, and the dice change as soon as they are ticked.
  * New Concealed status: each stack (up to 3) is a setback die on ranged attacks at the character, and a boost die on its own Stealth checks.
  * Ship Weapon Difficulty by Silhouette: a ship weapon fired with a target set starts at the difficulty the silhouettes give (Age of Rebellion Table 7-5): Average within one silhouette, Easy when the target is 2 or more bigger, Hard, Daunting or Formidable when it is 2, 3 or 4+ smaller.
  * Force Points on Roll Cards: a roll with light or dark side results, made by a character with a Force rating, gets a Use Force Points button. A light side Force user pays 1 strain and gains 1 Conflict for each dark side pip used; a dark side Force user pays 1 strain for each light side pip and gains 1 Conflict for each dark side pip. No Destiny Point is flipped (house rule). A character counts as a dark side Force user when Mystic Alignment gave it the Dark Side Alignment effect, or when the box in the dialog is ticked (remembered per character). What was used is recorded on the roll, so a pip cannot be used twice.
  * Fear Checks: a Fear Check button in the GM's token controls. Pick who faces the fear, how afraid (Easy to Formidable), its reputation (up to three upgrades) and Discipline or Cool. Player characters get a roll request, the GM rolls for the rest, and a card follows the results. Failure gives a setback die on every check for the encounter, threat is strain (optionally three threat stagger instead), despair makes every check one difficulty harder for the encounter and gives player characters with a Force rating Conflict equal to the difficulty, each advantage is a boost die on another character's fear check in the same group, and a triumph clears earlier fear penalties or, when there are none, makes the character fearless for the rest of the encounter. Optionally, a failed check gives those characters Conflict instead of the failure and threat penalties (Force and Destiny's "fear leads to anger"). The penalties end with the combat or when the GM ends the encounter.
  * Environmental Hazards: a Hazards button in the GM's token controls, for the selected tokens. Falls deal damage (less soak) and strain by distance; each character can first soften the fall with an Average Athletics or Coordination check (successes off the damage, advantages off the strain, a triumph shortens the fall). Long and Extreme falls incapacitate and offer a Critical Injury at +50 / +75. Fire, acid and corrosive atmospheres deal wounds equal to their rating, suffocation 3 strain, vacuum 3 wounds, at the start of each of the character's turns (or with Apply a Round out of combat); vacuum and drowning run out of breath after Brawn rounds. A character pushed past its wound threshold by a hazard or a fall, or still past a threshold when the hazard comes round again, is offered the Critical Injuries the rules call for, and fire or acid can be put out with a Coordination check from the card.
  * Talent Use Tracking: talents whose text says once per session, encounter or round get a Use button on the talent list and in the Character Pilot's new Limited Talents section. Using one posts a card and marks it used until the session (Request Destiny Roll), the encounter or the round is over; a GM can use one again anyway. Second Wind recovers its strain when used. Recover Strain now adds Rapid Recovery's ranks, and Balance's Force dice (each light side pip one more strain).
  * Vehicle Pilot: the Character Pilot opened on a ship or vehicle, by its owner or anyone registered in its crew. It shows speed, system strain and hull trauma, counts the round's Pilot Only maneuvers (silhouette 1-4: one, and a second for 2 system strain; larger: one) and runs Accelerate / Decelerate, Fly / Drive, Punch It (1 system strain per point of speed gained), Evasive Maneuvers and Stay on Target (both last until the end of the pilot's next turn and are read by every attack at or by the vehicle), Angle Deflector Shields, Gain the Advantage (a Piloting check by relative speed against the targeted vehicle; on a success Evasive Maneuvers are ignored until the end of the next round) and Damage Control (a Mechanics check by how damaged the vehicle is: system strain per success, hull trauma per success once per encounter, or a Critical Hit).
  * Force Duels: a Force Duel button in the GM's token controls, for two selected or targeted Force users. The duel runs from a chat card: each round both roll a Force power check (their skill plus Force dice equal to their Force rating), each success is 1 strain on the other, last round's winner upgrades their check, switching power adds a setback die, a duelist may withdraw (the other then rolls alone, one difficulty easier), and the duel ends when someone's strain passes their threshold.
  * The Critical Roller can be opened with a flat bonus (`ApplyCrit.openRoller(actor, { bonus: 50 })`), used by the long falls.

`4.0.28`
* New table tools, taken from the Genesys FFG Options Enhancer 1.2.0 and built into the system. Each one can be switched off in Configure Settings, Table Tools.
* Features:
  * Encounter Recovery: each character gets one strain recovery check per encounter, as the rules intend. Recover Strain refuses a second check that encounter for players; a GM is asked whether to allow it. The check counts as soon as it is rolled, so a player can no longer roll twice and keep the better result. An encounter ends when a combat that was fought is deleted, or when the GM presses End Encounter in the Character Pilot's GM tools (for scenes fought without a combat). When it ends, a chat card lists the player characters from it who have strain to recover, each with a Recover Strain button for its owner. The card's rows update by themselves when a character recovers.
  * Medicine: a new button on the Wounds box of character and nemesis sheets, and in the Character Pilot's new Recovery section. The healer picks a patient (their target, the selected token, themselves, or any character on the scene) and either heals wounds or treats a Critical Injury. The difficulty is worked out from the patient: Easy at half the wound threshold or less, Average above half, Hard past it, or the injury's severity. Treating yourself adds two difficulty and working without a medical kit one, up to Daunting. The check uses the normal roll dialog, and the result applies itself: each success heals a wound and each advantage a strain. A successful wound treatment also heals one more wound per rank of the healer's Surgeon talent and one more strain per rank of Physician, counting the ranks from every specialization tree and talent the healer has; the dialog shows what they add. Physician's strain is used before any advantages, so as many advantages as possible stay free. The advantages that healed strain are marked spent, so Spend Results does not offer them again. A healed Critical Injury is removed, together with everything the crit automation put on the character. A patient can have their wounds treated once per encounter. A failed Critical Injury treatment can only be tried again after a week of world time. A GM can allow either sooner. Players can treat other players' characters; the change goes through the GM, so a GM has to be online.
  * Range-Based Attack Difficulty: a weapon attack made with targets set now opens at the difficulty of the range to the target: Easy at Engaged and Short, Average at Medium, Hard at Long, Daunting at Extreme, and Average for a melee weapon. With several targets the hardest sets it. The roll dialog shows the band and distance it measured, and warns when a target is beyond the weapon's range, or not engaged for a melee attack. This works from the sheet, the Character Pilot and hotbar macros. Ship weapons are not changed, since vehicle combat sets difficulty by silhouette. Without a target, attacks open at Average as before.
  * Range Band Rings: a new Range Bands toggle in the token controls shows rings around your selected token, one per band, each labelled with how far it reaches, and a line to each target saying which band it is in. Each player switches their own rings on. During a combat the rings stay where the token started moving that round, so you can see how far it has come. The Pilot's new Range section shows the band to each target, switches the rings, and shades the area 1 or 2 maneuvers cover. Nothing is saved on the token: no movement history is recorded.
  * Range is measured in the scene's own units, the numbers Foundry's ruler shows, edge to edge between the tokens, with the height difference added. Gridless maps work the same as gridded ones. How far each band reaches can be set per scene in Scene Config, on the Grid tab, in that scene's units, so a space map in kilometres just gets bigger bands. A band left blank there uses the world default, set in grid spaces in Table Tools (Engaged 1, Short 6, Medium 24, Long 60, Extreme 120).

`4.0.27`
* Checked against Stylish Shop 2.2.0 and Stylish Relationship Tracker 1.6.0. The shop's item quantity path still needs the system's seeding, and Relationship Web, its archive launcher and Bond Invocations still read the tracker through the same API.
* Fixes:
  * Relationship Web: a bond on the tracker's new Shared party progress could be missing from what players see under "Everyone Sees Bonds Involving Player Characters". The tracker can unlock such a bond through the shared progress while its saved record still says locked, and the web checked the saved record. It now goes by the tracker's own lock filter.

`4.0.26`
* Checked against Cinematic Cut-ins 3.0.1. The system's turn fix still applies to it: an adversary's entrance cut-in plays once, when its initiative slot is claimed, and does not replay on slot claims, flag changes, un-claiming and re-claiming, stepping back and forward, or a new round.
* Fixes:
  * Cinematic Cut-ins 3.0 can show the GM a Versus cast picker when combat starts, and it holds the first turn's cut-in until the GM chooses. If the GM moved to the next turn while the picker was open, the first unit's entrance would have played late, after its turn was already over. It is now skipped, as the module intends.

`4.0.25`
* Verified on Foundry 14.370 (`compatibility.verified` "14.370"). Before, the launcher listed the system as an unverified build there. No code changes were needed for 14.370: every actor and item sheet, Active Effects, dice pools and roll cards, Apply Damage, and the initiative slots all work on it. That includes removing the active slot, which core 14.370 now advances itself (#14912).
* Fixes:
  * The Cinematic Cut-ins and Monk's Combat Details shims no longer report that they failed. Both were applied, but their closing log line called a logger method that did not exist, so the console showed "Failed to apply the ... shim" every time the world loaded. The system logger now has `info`.

`4.0.24`
* Fixes:
  * Buying a signature ability upgrade charges its cost again. The cost shown in the box is worked out from the upgrade's row, but the buy button read a stored cost that the importer never writes and only a save from the ability's sheet fills in. So the first upgrade bought on a newly added ability (up arrow or drag and drop) was learned for 0 XP and logged as "for xp". The cost is now derived when the item is prepared, as specialization talent costs already were, and the button uses the same value as the box. Upgrades learned this way can be refunded (for 0 XP, since nothing was paid) and bought again.
  * Refunding a talent or upgrade from its tree sheet refunds that node's own purchase. The log entry was found by its description, and trees repeat names (35 imported signature abilities and 147 specializations do, such as two Add Boosts or Reflect in two rows), so one node's refund could be paid out of another's purchase: 5 XP back for a 10 XP talent, or 15 back for a 5. Entries record the node they bought, and the refund now matches on that, as the XP log's own refund button already did.
  * A refund that returns 0 XP now closes its purchase in the XP log, adding a "refunded ... for 0 xp" line. Before, the purchase kept its refund button after the talent, upgrade or item was gone. This covers all five refund paths.
  * A purchase with no usable cost is refused with a warning instead of charged. A blank cost (a hand-built Force power upgrade left empty, say) was bought for nothing. A cost that came out as NaN on the purchase dialog was worse: the XP field stores a non-number as 0, so it would have wiped the character's available XP. Confirming the purchase dialog with nothing picked no longer throws.

`4.0.23`
* Fixes:
  * Data Importer: talent modifiers on skills whose key the world's skill list spells differently are no longer dropped. Dice modifiers (boost, remove setback, Force dice and the rest) and talents that grant career skills compared OggDude's skill name with the list's keys, so under a list keyed Ranged-Light, Piloting-Space or Knowledge-Lore every such modifier was lost: Basic Combat Training, Tactical Combat Training, Vehicle Combat Training, Pilot Training, Well Traveled and Secrets of the Force imported without those career skills. They now use the same name matching as career skills. Gear, armour and attachment dice modifiers go through the same code.
  * Data Importer: OggDude's talent damage bonus is now imported, as a Skill Damage modifier. Feral Strength's +1 damage per rank to Brawl and Melee was never brought across.
  * Data Importer: OggDude's "reduce the difficulty" dice modifier (DecreaseDifficultyCount) is now imported, as a Skill Decrease Difficulty modifier.

`4.0.22`
* Fixes:
  * Data Importer: careers and specializations now import with their career skills. The importer stored each skill's OggDude name, but career skills are stored by the key the world's skill list uses, so with a custom list (such as one keyed Knowledge-Science, Ranged-Light and Piloting-Space) almost every career skill matched no skill. Even plain ones failed, because OggDude names carry a trailing space. The career sheet showed the slots blank, and the career skill effect flagged nothing on the character. Names are now matched to the skill list's keys (and labels) with spacing and punctuation ignored. Skills the list doesn't have, like the data set's "(DO NOT USE)" ones, are left out. A career or specialization with more career skills than it has slots now logs a warning for each skill that doesn't fit, instead of silently losing it.
  * Career skills already on careers and specializations are repaired too: after importing careers or specializations (with Relink Careers and Species ticked), or with `game.ffg.repairCareerSkills()`. Each stored name becomes its skill's key, so the character's career skills apply again. A copy on a character or in the Items directory takes the imported career's or specialization's skills when everything it has is on that list, which fills in skills it never got. A copy holding a skill the imported one lacks was set by hand, and it keeps its own list with only the names fixed.
  * Careers now hold up to 12 career skills and specializations up to 8 (they held 8 and 5). Technician and Retired Clone Trooper had more skills than that in the data set, and the extras were lost. A sheet shows the usual 8 (or 5) slots, plus any in use beyond them and one empty slot to add another, so a full career now offers a 9th. Existing careers and specializations read the new slots as empty; nothing needs migrating. The importer, the sheets and the career-skill effect read the slot count from the item's data model instead of hard-coding it.

`4.0.21`
* Features:
  * Species are relinked too. The importer's Relink Characters' Careers option is now Relink Careers and Species. After you import talents or species, every species' dead talent links are pointed at the talent of the same name, and modifiers whose effects an earlier import left empty or missing get them rebuilt. A species whose talents were imported again without it lost every talent link, so dropping it on a new character silently granted none of its talents. A character's own copy of a species keeps the talent names it was given, because removing the species deletes the talents it granted by name. For species you cannot import again, a macro can run the same repair at any time with `game.ffg.relinkSpecies()`.
* Fixes:
  * Data Importer: a species with two or more talents was imported with none of them linked, so it granted no talents to a new character. In the current data set that was Anx, Hutt, Letha, PNCA Antique and Rene.
  * Data Importer: importing with Delete Existing Compendiums unticked now replaces each tree instead of laying the new tree over the old one. A signature ability, Force power or specialization whose tree had changed kept every connector line the new tree no longer draws, and each such import gave a specialization's talent boxes another copy of their modifiers.
  * Data Importer: importing with Delete Existing Compendiums unticked no longer breaks modifiers. Every import gives an item's modifiers new keys, and its Active Effects are named after those keys, but an in-place update never rebuilt them: the old effects were emptied and the new keys got none, so the compendium copy of every talent, species or other item with a modifier applied nothing (Grit gave no strain). A copy put on a character was repaired as it landed. The importer now rebuilds an updated item's effects the way creating it does.
  * Leaving Delete Existing Compendiums unticked is now the way to update a data set in a running campaign. Tested on every type in the data set except Skills: an in-place import gives each of 4,130 items the same name, data and effects as a clean rebuild, and every compendium entry keeps its id, so nothing that links to one breaks, from careers and species' talent lists to journal links.

`4.0.20`
* Features:
  * Data Importer: a new Relink Characters' Careers option, ticked by default, runs after importing careers, specializations or signature abilities. Importing with Delete Existing Compendiums ticked rebuilds the compendiums with new ids, so every career already on a character pointed at specializations and signature abilities that no longer existed: the career sheet showed them as broken links, in-career specializations could not be bought, and a signature ability the data set had renamed was no longer offered for purchase. Each career on a character or in the Items directory now gets the lists of the imported career with the same OggDude key: links point at the new entries, names follow the data set, and specializations or signature abilities the data set no longer gives that career are removed. Anything added to a career by hand from outside the imported compendiums is kept. A macro can run the same pass at any time with `game.ffg.relinkCareers()`.
* Fixes:
  * Data Importer: a signature ability's base ability box showed the ability's opening story instead of its rules. OggDude keeps the base ability's text on the tree's top node and the story in the record's description, and the importer used the description. It now uses the top node's text, and the description only when the node has none.
  * Data Importer: when an export held two signature abilities with the same key (a stock ability and a reworked copy of it, or an old draft left behind under another name), whichever came last in the zip was imported, usually the stock one. The most edited record is now imported, and of two equally edited ones, the newer file.
  * Data Importer: careers now list exactly the signature abilities the data set gives them. Links were only ever added, so a career kept an ability that had been replaced or moved to another career; with Delete Existing Compendiums unticked, signature abilities were not linked to re-imported careers at all; and an ability that belongs to several careers was linked to none of them.
  * Data Importer: with Delete Existing Compendiums unticked, a record updated in place was handed on with its old name and data, so careers listed a renamed specialization under its old name and specializations were built from their talents' old text.

`4.0.19`
* Fixes:
  * Relationship Web: re-centring no longer occasionally logs "attribute viewBox: A negative value is not valid" and jolts for a frame. A busy or throttled page can stamp an animation frame with a time from before the move began, which ran the move backwards past its start point; the move now never runs outside its start and end, and the web's frame is never given a negative size.

`4.0.18`
* Fixes:
  * Relationship Web: portraits no longer land on top of each other. Spacing a ring worked one way round the circle, so on a crowded ring the last portrait could be pushed round onto the first (on the left of the web). In a test of 60 random webs, 1,087 of 2,577 possible centres had overlapping portraits; after the fix none do, and no two portraits on a ring come closer than the minimum spacing.
  * Relationship Web: a relationship recorded by name only now finds its actor when the names differ a little, so the same person no longer appears twice. The bond's name and the actor's name are compared word by word, ignoring quotes and punctuation: "Buggsy" finds Beckett "Buggsy" Hudson, "Enrique Fresno" finds Enrique "The Miser" Fresno, "Circe Cortez" finds Circe, and "Natalia Holland" finds Dr. Natalia Holland ahead of an NPC called just Natalia. When two actors fit equally well (a bare "Rene" with two Renes in the world), or there are fewer than three letters to go on, the bond keeps a portrait of its own rather than guessing. A name with different words ("Santo Rharnog" for Santo NogRhar) is still not matched: link that relationship to its actor in the tracker.
  * Relationship Web: a relationship whose target is a token, or a bare actor id, is now placed on that actor, the way the tracker itself finds it, instead of appearing as a separate person.

`4.0.17`
* Changes:
  * Relationship Web, decluttered. A busy web drew every bond between everyone, two halves to a line, and was hard to read.
    * Only the centred character's lines are drawn now. Hover over any other portrait to see its lines, from that character's side, while the pointer is on it. Right-click it, or click the eye beside that person in the panel, to keep their lines shown until you centre someone else (opening the web on another character also clears them); a shown character's portrait glows. Show Every Bond (the eye in the toolbar) draws every line, and each user's choice is remembered. Characters with no line drawn to them are dimmed until one is.
    * Each line shows one bond instead of two halves. On the centred character's lines it is their own bond toward that person, in its colour and thickness, with one rank badge. On a shown character's lines it is that character's bond. A line only shows the other side's bond when that side holds none, such as an NPC's bond toward the centred character. Hover over a line to see both sides.
    * The web no longer marks bonds as "Not Returned" (or "None Known" for players), in the lines, the legend or the panel.

`4.0.16`
* Features:
  * Relationship Web: a new table tool that draws every bond kept by the Stylish Relationship Tracker as one web, like the bond chart on Fabula Ultima's party sheet. The tracker only ever shows one character's relationships at a time; the web shows how everyone's are linked. Every character and NPC that holds a bond, or is the subject of one, is a portrait. One character sits in the centre, the people they are bonded to form the first ring, theirs the next, and anyone with no link to the centre waits, dimmed, on an outer ring. Click a portrait (or pick a name from Centre On) to move it to the centre. Each line is drawn in two halves, one per side: blue for a positive bond, red for a negative one, dashed where the bond is not returned. Thicker halves are higher ranks, and the centred character's lines carry rank badges. Hover over any line for both sides' roles and ranks. The panel beside the web lists the centred character's own bonds and the bonds others hold toward them, with Open Archive and Open Sheet buttons. Drag to pan, scroll to zoom, and double-click a portrait to open its archive. The web updates as relationships change.
  * Open it from the Relationship Web button in the token controls, or from the new button next to the close button in the tracker's archive, which swaps the archive for the web centred on the same character (Open Archive swaps back). A macro can call `game.ffg.RelationshipWeb.open(actor)`.
  * Players see what the tracker lets them see: hidden, GM-only and locked relationships never appear, other characters' bonds appear only when the tracker lets that player view them, and someone the player does not know is shown as ??? (as in Invoke a Bond). The one exception is bonds that involve a player character (a character sheet with a player owner): every player sees every bond a player character holds, toward other player characters and NPCs alike, and every bond an NPC holds toward a player character, even when the tracker would not let them open the holder's archive. Relationships marked GM-only or owner-only, and locked ones, still stay hidden, as do bonds between NPCs, so marking an NPC's relationship GM-only keeps its feelings secret. Player characters are always shown by name; an NPC only to players who know it (Limited or better). The tracker only hands a player their own view, so a player's web gets these bonds from the GM's client: a GM must be online, and without one the web shows only what the tracker allows and says so. Switch the exception off with Everyone Sees Bonds Involving Player Characters in Configure Settings > Table Tools. Organizations are left out. A relationship recorded by name only joins the actor of the same name when there is one; otherwise it gets a portrait of its own. Turn it off with Relationship Web in Configure Settings > Table Tools.

`4.0.15`
* Features:
  * Macros can now remove a healed Critical Injury or Critical Damage item from an actor the player does not own. A player treating another PC's injury used to get "lacks permission" when the macro deleted the injury. The GM bridge (`modules/helpers/gm-bridge.js`) now has a `heal-crit` operation. When the player can't delete the item, the bridge passes the request to the active GM. Only crit items can be removed this way. Any other item ids are ignored.

`4.0.14`
* Fixes:
  * Apply Damage and Apply Crit on an attack card always respond now. Clicking either one sometimes did nothing but expand the dice breakdown. The card sits inside the roll, and a click anywhere in the roll expands its dice. Each button used to get its own click handler from the code that draws the chat card, and a copy of the card could end up without it: on a card whose text holds a dice code (a weapon or quality name in brackets is enough) the handler is attached only after the card's dice symbols are redrawn, a card redrawn after that lost it, and the click then fell through to the dice. The buttons are now handled once for the whole page, ahead of the dice breakdown, so every copy of the card works whatever state it is in: in the chat log, the chat notifications, the chat popout, and a chat log moved into a window of its own.
  * Clicking Apply Damage again while its window is already open brings that window to the front. It used to do nothing, which looked like another failed click when the window had ended up behind a sheet.
* Features:
  * New chat messages pull the chat log down to them. Foundry only scrolled for a new message when the log was already at the very bottom (or the message was your own), so after scrolling up even a little the log stopped following. It also scrolled once, before the card had finished drawing (roll cards grow after they appear), which left the newest card half out of view. Each new message now scrolls the log to the bottom and keeps it there while the card settles; scrolling by hand in that moment stops it. A message that arrives while the chat tab is hidden or the sidebar is collapsed is scrolled to when the chat is shown again. Untick Follow New Chat Messages in Configure Settings (a per-user setting) to stay where you are when you scroll up.
  * Players can un-claim their own initiative slot: Un-claim Initiative Slot on the right-click menu of the combat tracker and of the combat carousel, on a slot their own character holds, and an Un-claim Slot button next to "Your Turn" in the Character Pilot. The GM's client makes the change, so a GM must be online. GMs can still un-claim any slot. The tracker's menu used to offer players Un-claim Initiative Slot on any slot, where it did nothing, and Remove Initiative Slot, which only a GM can use; players now see only the entry for their own claim.

`4.0.13`
* Features:
  * Recover Strain button in the Strain box on Character and Nemesis sheets, where the Rest button sits in the Wounds box. It is for the end-of-encounter check: a Simple (-) Cool or Discipline check where each success recovers 1 strain. The button asks which skill to roll and shows each skill's dice. Cool and Discipline are listed, plus an Other Skill dropdown for characters whose talents let them use a different skill. The check then opens in the usual roll dialog with no difficulty, so boost dice and the like can still be added. Once it is rolled, net successes come off current strain and a chat line reports the change (for example "Recovers 3 strain (5 → 2)"). The dialog opens on the skill that character used last time. On first use it opens on whichever of Cool and Discipline averages more successes. Advantage stays on the card for Spend Results, as with any other check. A reroll or a Bond Invocation made afterwards does not change the strain already recovered, so fix that with the steppers if needed.
  * Character Pilot: players can add statuses to the character they are piloting. The Statuses section now has an Add Status dropdown under the status list, grouped like the Token HUD: Next Check, This Combat, Conditions, Other. Dice statuses stack, so adding Boost Next Check twice gives two boost dice, the same as two Aims. Other statuses can be added once and are marked Active while on. Remove them with the × on the status as before. Adding a status does not cost a maneuver and works outside your turn. Defeated is not offered; the combat tracker sets it. The GM-only target tools are unchanged.
  * Players can use Apply Damage and Apply Crit on attacks made by minions, rivals, nemeses and vehicles. That includes a ship weapon fired by a crew member from the vehicle sheet. Until now Apply Damage was GM-only and Apply Crit only showed for the GM and the player who rolled, so a player hit by an adversary had to wait for the GM. Now the player who was hit can apply the damage to their own character and choose their own Block or Deflect. Changes to characters they do not own still go through the GM's client. A character's own attacks are unchanged: Apply Damage stays GM-only and Apply Crit is for the GM and the roller.
  * Both buttons pick the token to apply to differently for players. A targeted token the player does not own now comes after the token the attack was rolled against. Before, a player still targeting an enemy from their own last attack would have applied a trooper's shot to that enemy instead of to themselves. The GM's order is unchanged: current target, then the token the attack was rolled against, then the selected token.
  * Three new statuses for talents that make a character harder to hit, such as Dodge, Sense's Control upgrade or a pilot's evasive flying: Upgrade Incoming Ranged Attacks, Upgrade Incoming Melee Attacks and Upgrade All Incoming Attacks. Each one upgrades the difficulty of that kind of attack once for every stack it has. With Status Icon Counters running, the number on the token's badge is the number of upgrades, so a GM can raise or lower it on the token as usual. Without the module the count is shown in the status name (for example "Upgrade Incoming Ranged Attacks ×2"). Ranged and melee stacks add to the All stacks: a character with Ranged ×2 and All ×1 has a blaster shot at them upgraded three times and a vibroknife attack once. Ranged covers Ranged (Light), Ranged (Heavy) and Gunnery, melee covers Melee, Brawl and Lightsaber, and skills set up under Additional Defence Skills count as whichever kind they were given. A weapon rolled with any other skill only meets All. The upgrades are applied when the attack's roll dialog opens, from the tokens the attacker has targeted, in the same way defence dice are. With several tokens targeted, the one with the most upgrades counts. They work on vehicles too, for a gunner firing a ship weapon. They also apply when Use Defense is switched off, because someone put the status on deliberately. They stay until removed, so take them off when the talent's effect ends. The Downgrade Difficulty button in the roll dialog takes one back if needed.
  * Character Pilot: a new Upgrade Incoming Attacks section with a stepper for each of the three statuses (Ranged Attacks, Melee Attacks, All Attacks). + adds a stack, − removes one, and removing the last stack removes the status. Like Add Status, the steppers do not cost a maneuver and work outside your turn, since Dodge and similar talents are used when the character is attacked. The statuses can also be added from the Token HUD or the Add Status dropdown.
* Fixes:
  * A talent from a specialization tree no longer opens with another talent's text on the Talents tab after FFG Tree Sync updated that tree. Each tree box remembers which talent it was first built from, and Tree Sync rewrites a box's name and text but keeps that link. So when a tree's layout changed between versions, a box could read "Block" while still pointing at Unyielding. The tree showed it correctly, but expanding Block on the character sheet looked it up through the old link and showed Unyielding's text. Refunding and rebuying it did not help, because buying a talent does not touch the box. Expanding a talent, Send to Chat (its text and its icon) and the talent's info button now go by the talent the row shows. The box's own text is what you see, the same text the tree shows. FFG Tree Sync 1.1.1 also repairs the links themselves: sync the tree again from its up-to-date copy.
  * With talents organized into tabs, two talents caught by the same stale link (Block and Unyielding above) no longer move together when you drag one of them. They used to share a single place in the list. After this update they start out in the default tab, so move them back if you had filed them somewhere else.

`4.0.12`
* Fixes:
  * Apply Crit and Apply Damage work on a selected token, and no longer need a target that is still targeted. Both buttons read only the token you had targeted at the moment you clicked. Selecting the victim instead of targeting it got you nothing but the dice breakdown expanding (the buttons sit inside the roll, so every click on them also toggled it) and an easy-to-miss "Target a token" warning. Targets also do not last: Monk's Combat Details clears them when your turn ends, so a crit resolved a little later failed the same way. The buttons now use, in order: the token you have targeted, the token the attack was rolled against (the card records it; Spend Results already used it), then the token you have selected, as long as exactly one is selected and it is not the attacker. Clicking them no longer expands the roll.
  * The Critical roll now counts the extra times the weapon's Critical rating was triggered through Spend Results. Each trigger beyond the first adds +10, and Apply Crit fills it in as "Extra Critical Activations". The field used to start at 0 whatever was spent, and was labelled in a way that suggested the first trigger counts too.
  * Cinematic Cut-ins: an adversary's round-1 Turn Start cut-in no longer replays all through its turn, and now plays for whoever claims the initiative slot. On Foundry V14 the module took every update to the encounter as the start of a new turn: claiming an initiative slot, a "next allied check" bought with Spend Results, any flag a module stores on the combat. (V14 stopped resetting `combat.previous` on updates that leave the turn alone, and the module relies on it.) It also played the cut-in of whoever rolled the slot's initiative, even when another unit claimed the slot. A unit's Turn Start now plays once, when it claims the slot (or when its turn comes round on a slot it already holds); an unclaimed slot starts nobody's turn; releasing a claim and taking the slot again does not replay it; and Turn End plays when the encounter moves on. Combat Start and Round Start scene cut-ins are unchanged.
  * Music on Repeat that played once and then went silent for one player, and tracks that never finished so the playlist could not move on. Chromium-based browsers (verified on Chromium 152; Chrome, Edge, Brave and the Foundry desktop app share this code) stick at the end of about one decoded track in eight. The browser's arithmetic puts the end of the track a hair past its last sample, so instead of wrapping to the start it repeats its final 3 milliseconds for ever: a faint buzz or silence while Foundry still shows the track playing. Which tracks are hit depends on the track's length at the player's audio output rate, which is why the same track looped for everyone else: "Fighting Wrecker (loop)" sticks at 48 kHz and loops at 44.1 kHz. Affected tracks are now trimmed by a sample or two before they play (inaudible). A quick check at start-up leaves browsers without the bug alone; Firefox does not have it.

`4.0.11`
* Fixes:
  * The roll dialog's success chance now counts setback dice. Since 2.1.0 the dialog sent them to the simulator under a key it does not read (`setbackDice`; the library spells it `setBackDice`), so it simulated every roll as if there were no setback dice and the percentage never moved however many you added. Example, 2 Ability + 1 Proficiency against 2 Difficulty: the dialog showed about 67% with 0, 1, 2 or 4 setback dice. It now shows about 67%, 59%, 51% and 36%. The 2.1.x note below that claims to fix this had it backwards: the original code was correct, and that change is what broke it. Only the displayed percentage was wrong. The dice actually rolled always included the setback dice.

`4.0.10`
* Fixes:
  * Damage no longer rebuilds open character sheets. When wounds, strain, hull trauma or system strain changed anywhere except the sheet's own steppers (Apply Damage on a chat card, the token HUD's bars, crit automation, a macro), every client with that sheet open re-rendered the whole sheet, all ten tabs and about 2,500 elements: about 190 ms each time on a fast PC in Firefox and Chromium alike, and several times that on a slow one. Those updates now just refresh the numbers and damage bars, as the steppers already did. Updates that change anything else, and minion and vehicle-group sheets (whose counts and group skills follow these values), still render in full.
  * Re-rendering a sheet laid out the wrong tabs first. The templates mark their first tab active (the character sheet marks two), and the sheet only switched to the tab you were on after the new content was in the page; in between, Foundry's scroll restore forced the browser to lay out the default tabs, then the real one again. The remembered tab is now marked active before insertion, on every actor and item sheet. Main-thread work per re-render on a 35-item character: Brave 102-138 ms down to 48-93 ms, Firefox 64-75 ms down to 49-52 ms. Tabs added by modules (netrunning) are restored as before.

`4.0.9`
* Features:
  * Death Tracker: three linked dots under "Other" on the Character sheet's Bio tab and the Nemesis sheet's General tab. Clicking an empty dot fills it and clicking a filled dot clears it; each dot is independent. Saved in the actor flag `flags.starwarsffg.deathTracker` (one true/false per dot), so the DataModels are unchanged. Only owners can change it; observers see it read-only.

`4.0.8`
* Fixes:
  * Apply Crit applied the wrong Critical Hit to vehicles in worlds whose Critical Damage table did not match their crit items. In Zyraitix the table had the Edge of the Empire ranges while the items are the later rulebooks' table: a roll of 91-144 landed on the wrong hit, 100-108 pointed at a Shot Up item that does not exist and failed, and Engine Damaged and Shield Overload could never be rolled. When a world updates, a Critical table that disagrees with its crit items is rebuilt from them, one result per item at the item's range. A table whose items overlap or lack a range is left alone with a warning. `game.ffg.repairCriticalTables()` runs it again.
  * A Critical table result that points at a missing item now falls back to the crit items' own ranges instead of failing the roll.
  * Crit items: Gruesome Injury's severity is Daunting (it was Hard), Dead's and Vaporized's is none (they were Formidable). Slowed Down's text says "on his next turn", Fire!'s page reference is 228, and typos in Knocked Off Course, Power Fluctuations and Engine Damaged are fixed. Like the 4.0.7 repairs, these run once on update and only change what is still wrong.
  * The system's own Critical Damage table (offered by Apply Crit in a world that has none, or `game.ffg.setupCriticalTables()`) follows the same rulebook layout: Engine Damaged and Shield Overload instead of Shot Up, with the matching ranges and severities. Compromised is Average there, as in the rules.

`4.0.7`
* New table tool - Critical Injury Automation. When a Critical Injury or Critical Hit is added to a character, adversary or vehicle (from Apply Crit, the Critical Roller, or dragged onto the sheet), the GM's client applies what it does and posts a card, whispered to the GM, the target's owners and the attacker, listing what was applied and what is left to the table:
  * Strain at once: Minor Nick and Bowled Over (which also knocks the target prone), and system strain for Mechanical Stress, a vehicle with no defence hit by a shield crit, Shield Overload and Fire!.
  * Statuses for as long as the crit says: Stunned (staggered until the end of their next turn), Knocked Senseless (staggered for the encounter), Slightly Dazed (disoriented for the encounter), Blinded (blinded until healed), Fire! (burning). A status the target already has for longer is never cut short.
  * The next check: Off-Balance adds a setback die, Stinger a difficulty die (new kind of Next Check status for tools that apply one).
  * Until the end of the encounter: Head Ringer, Fearsome Wound and Agonizing Wound (+1 difficulty on their two characteristics' skills), Compromised (+1 difficulty on every skill), Scattered Senses (the roll dialog opens with no boost dice), Hamstrung (no free maneuver), Winded (no strain for extra maneuvers).
  * Until healed, as modifiers on the crit itself: Horrific Injury (1d10 picks the characteristic, which is 1 lower), Maimed (+1 setback on all checks), Blinded (difficulty upgraded twice, three times for Perception and Vigilance). Gruesome Injury does the same, but never takes a characteristic below 1.
  * Turn limits, enforced by the Character Pilot: no actions while staggered, no free maneuver (Distracted on their next turn, Hamstrung), one maneuver at most (Temporarily Lame), no second maneuver for strain (Winded), and At the Brink's strain for each action, charged by the Pilot's action or by the first check rolled on the character's own turn. Slowed Down refuses any initiative slot but the side's last one on their next turn.
  * Sudden Jolt unequips the weapons in hand. Discouraging Wound flips a light side Destiny Point to dark (dark to light for an NPC). Overpowered puts a Make Free Attack button on the card for the attacker, which rolls the attack's dice pool again.
  * Bleeding Out: 1 wound and 1 strain at the start of each of the character's turns, and for every 5 wounds past the threshold a card with a Roll Critical Injury button. The End is Nigh says when the character will die (after the last slot of the next round) and posts again when that happens; Dead says the character is dead. Neither applies the Defeated status or changes the combat, so the table decides what happens.
  * Vehicles: defence lost in the hit zone (the GM is asked which) or in all zones, max speed (Engine Damaged, Engines Down), halved thresholds (Destabilized), armour for Shield Overload without defence. Jostled gives the registered crew 1 strain and disoriented for a round; Tailspin adds 2 setback to the vehicle's attacks and immobilizes the crew until the end of the pilot's next turn; Shot Up picks a random crew member and offers a Roll Critical Injury button; Component Hit is marked until the end of the next round. Breaking Up says when the vehicle will be destroyed (after the next round) and posts again when that happens; Vaporized says it is destroyed. Neither applies the Defeated status.
  * Healing a crit (deleting it) takes away everything it applied, except what was already spent (strain, a flipped Destiny Point).
  * Each crit on the sheet's crit list has a switch to turn its penalties off, for talents and powers that let a character ignore critical injuries. A switched-off crit's modifiers, statuses' dice, turn limits and Bleeding Out stop until it is switched back on; switched off during a combat, it switches back on when that combat ends. The switch also covers modifiers added to a crit by hand.
  * Narrative results (Crippled, Navicomputer Failure, Power Fluctuations, Major System Failure, Major Hull Breach) are listed on the card only.
  * Can be switched off under Configure Settings → Table Tools → Critical Injury Automation.
* Critical injury fixes, made once when a world updates (and again with `game.ffg.repairCriticalItems()`), on world items and on the copies on actors and tokens:
  * Head Ringer's description said Presence and Willpower, copied from Fearsome Wound. It now reads Intellect and Cunning, as the injury does.
  * Compromised's modifier is removed. The automation applies Compromised itself, so a modifier on the item would count its difficulty twice.

`4.0.6`
* Fixes:
  * Combat Carousel: when a combatant is marked defeated, its own slot is now the one shown as Unused. The carousel used to mark the side's last open slot instead, even when the defeated combatant's slot came earlier, so a living unit's slot showed as Unused while the fallen one's stayed open. The same applies to the slot of a combatant whose token was deleted, and to the generic slot a removed combatant leaves behind. A side's last open slots are only marked Unused when it still has more open slots than units left to act after that.

`4.0.5`
* Combat Carousel: the GM can right-click a card to un-claim or remove its slot, as in the sidebar tracker. Un-claim Initiative Slot (shown on a claimed slot) releases the claim. Remove Initiative Slot takes the slot out of the order after asking, and as in the tracker a claimed slot has to be un-claimed first. Both use the tracker's own code, so the two always agree.
  * This is the quick way to clear the slots a fight leaves behind. With the default Remove Combatant Action (Combatant Only), a combatant removed mid-combat, including by deleting its token, leaves its slot behind as a generic one, and the carousel marks a side's spare slots as Unused. On Foundry 14.369, deleting the token of a combatant in an encounter linked to its scene does not remove the combatant at all (a core bug); Remove Initiative Slot clears those too.
* New statuses: Failure Next Check and Threat Next Check. Like the other Next Check statuses, each adds its symbol to the character's next check and is removed once that check is rolled. Until now failure and threat could only be added for the whole combat.
* Fixes:
  * Monk's Combat Details' round markers in chat ("Round Start", "Round 2", "Round End") were dark grey on the dark sidebar and hard to read, with or without Space Opera UI. They now have light text there. The notification pop-ups and the popped-out chat window, where the markers have a light backing, keep their dark text.
  * Deleting a token mid-combat put the slot it left behind on the side of the actor's default token, not the side the token was on: a friendly token of a hostile actor came back as an enemy slot. The slot now stays on the token's side.
  * A slot left behind by a removed combatant was created without a side and only given one a moment later. Meanwhile the console logged "caught disposition issue" warnings and the carousel drew the slot as neutral. It now has its side from the start.

`4.0.4`
* Verified on Foundry 14.369. The setup screen no longer flags the system as unverified on this build.
* The fix for chat messages showing "11m 364d ago" now switches itself off on Foundry 14.369 and later, which fix the problem themselves. Nothing changes in play, and older builds keep the fix.

`4.0.3`
* Improvised Detonation builder: Powerful Blast now counts. The explosive's Blast is its damage plus 1 for each rank of Powerful Blast the character has, whether the talent comes from a specialization tree or is on the sheet directly. The builder shows the ranks next to Intellect and Mechanics and how the Blast was worked out, and the explosive's description records it. Explosives built under 4.0.2 keep the Blast they were made with.
* The explosive's description no longer reads "on a Average Mechanics check".

`4.0.2`
* New table tool - Improvised Detonation builder:
  * Characters with Improvised Detonation get a Build Explosive button on the talent's chat card (Send to Chat) and a Build Improvised Explosive entry on the talent's right-click menu. Both open a builder for that character.
  * The builder works out the check's difficulty: Hard, or Average with Improvised Detonation (Improved). With Improvised Detonation (Supreme), Burn +1, Concussive +1, Ensnare +1, Ion, Knockdown, Pierce +2, Stun +2 and Stun Damage can be added, the ranked ones up to three times each. Every choice makes the check one step harder, and once it reaches five difficulty dice each further step upgrades one to a challenge die, to five challenge dice at most.
  * Roll Mechanics Check opens the normal roll dialog at that difficulty, so the character's own modifiers still apply. The result is read back from the chat card, including a bond invoked on it or a Destiny Reroll that replaced it. A check rolled some other way can be entered by hand with Enter Result.
  * Damage is Intellect + Mechanics (twice Mechanics with Improved) + the check's successes, plus 2 for each triumph spent on it, which the builder lets you choose before the device is made. Blast equals the damage. A despair says the device goes off in the builder's face and for how much; a failed check without a despair builds nothing.
  * Add to Sheet puts the device on the character as an Improvised Explosive weapon: Mechanics, Engaged, no critical rating, encumbrance, rarity, price or hard points, undamaged, with Blast and the chosen qualities attached. Its description records how it was built.
  * The device's damage is final. Attacking with it later (to set it off, or to spend advantage on its qualities) shows that damage on the card and in Apply Damage instead of adding the new roll's successes again, and its Blast likewise deals just its rating.
  * The builder reminds you if the character already used the talent this session (a new session starts with Request Destiny Roll). It is only a reminder and blocks nothing.
  * Can be switched off under Configure Settings → Table Tools → Improvised Detonation Builder.

`4.0.1`
* Fixes:
  * Send to Chat on a talent learned from a specialization tree posts the tree's wording, the same text the sheet shows. It used to post the talent the tree was imported from, usually a compendium copy, so after editing a talent and syncing it into trees (for example with FFG Tree Sync, which never changes compendiums), chat kept showing the old text. The card keeps the talent's icon and now shows the character's rank for ranked talents. Talents already synced are covered with no re-sync; cards posted earlier keep their old text.

`4.0.0`
* New table tool - Destiny Rerolls (house rule):
  * Right-click a roll card and choose Destiny Reroll to spend a Destiny Point and reroll the same dice pool with the same added symbols. Each character gets 1 per session (Configure Settings → Table Tools → Destiny Rerolls Per Session). A confirmation shows the cost first.
  * The new card belongs to the player who asked for it, with the old card's speaker and visibility, and says which point was spent. As with bonds, a character owned by a player spends a light side point and an NPC a dark side point; a GM must be connected, and nothing is charged unless the reroll was made.
  * The roll it replaces is marked as replaced: it cannot be destiny-rerolled again, a bond cannot be invoked on it, and its results can no longer be spent from Spend Results.
  * The plain Reroll entry is unchanged and free, for talents and other effects that grant a reroll. Escalate is unchanged too.
* Bond Invocations and Destiny Rerolls now share one session: Request Destiny Roll starts a new one for both, and the destiny tracker's reset entry (now Reset Bonds and Rerolls) clears both. Bond invocations counted under 3.0.6 start from zero.

`3.0.6`
* New table tool - Bond Invocations (house rule, needs Stylish Relationship Tracker):
  * Right-click a roll card and choose Invoke a Bond to spend a Destiny Point on one of the roller's bonds. The bond's symbols are added to the roll as if they had been rolled: level 1-5 adds a success and an advantage, 6-9 a success and two advantages, 10 two triumphs. They cancel failure and threat like dice symbols do, and the card, Spend Results, Apply Damage and the weapon damage line all update.
  * A bond's level is its rank in the Relationship Tracker. Only bonds the tracker shows that player are offered; organizations, negative relationships and rank 0 are left out.
  * One bond per roll. Each character can invoke 2 per session (Configure Settings → Table Tools → Bond Invocations Per Session). Request Destiny Roll starts a new session, and GMs can also use Reset Bond Invocations in the destiny tracker's menu.
  * A character owned by a player spends a light side point, and an NPC a dark side point. A GM must be connected, and the GM's client makes the change.
  * Rerolling a roll that had a bond invoked on it does not carry the bond's symbols over.

`3.0.5`
* Fixes:
  * Buying several of an item from a Stylish Shop gives the buyer that many. Stylish Shop looked for item quantity at `system.quantity`, which in this system holds the quantity's fields rather than the number, so every multi-unit purchase arrived as a single item. Bought items also never stacked with ones already owned, and item requirements counted each stack as 1. When the GM loads the world, the system now sets Stylish Shop's Item Quantity Path to `system.quantity.value`, unless a GM has already chosen a different path there.

`3.0.4`
* Fixes:
  * The Character Pilot's Claim Slot button claims for the character the panel is open on. It used to claim for whichever token was selected on the canvas, so a GM piloting one character with another's token selected claimed for the wrong one, or was refused for the wrong disposition.
  * Knockdown's extra advantage for larger targets now applies. Only vehicles record a silhouette, so for everything else the target's token size stands in for it (a 2x2 token counts as silhouette 2), and the option says so when it raises the price.

`3.0.3`
* Fixes:
  * Strain from the table tools follows the actor that takes it. Minions and rivals (and a nemesis or character whose Strain Threshold is switched off) have no strain track: strain they suffer - Suffer Strain in Spend Results, the Stun quality, the Character Pilot's second maneuver, the GM's target tools - is now taken as wounds instead of being written to a track nothing reads, and Recover Strain is shown as unavailable rather than charging advantage for nothing. Apply Damage treats a nemesis without a strain threshold the same way.
  * A quality is recognised by its whole name, not its first word, so "Stun Setting" is no longer offered as a Stun activation in Spend Results.
  * The Character Pilot lists an adversary's weapons even though NPC weapons are never flagged as equipped.
  * The Combat Carousel sits below anything another module pins to the top of the screen (Simple Timekeeping & Calendar's bar) instead of over it.

`3.0.2`
* Enhancements:
  * Added a set of table tools, each with its own switch under Configure Settings -> Table Tools:
    * Roll Request. A new button in the GM's token controls asks one or more online players for a skill check: pick the players, the skill, the difficulty, upgrades, boost, setback and the roll's visibility. Each player gets a pop-up and a whispered chat card, and rolls through the normal roll dialog with their own character's ranks and modifiers (`game.ffg.RollRequestApp.open()`).
    * Spend Results. Roll cards show the advantage, threat, triumph and despair still unspent, with a Spend button. The dialog offers the combat table during an encounter and a shorter general table otherwise, the weapon's active qualities when the roll was an attack, and any options the GM has added (Configure Settings -> Spend Results Options). Spending is recorded on the roll and announced in chat, and mechanical effects are applied: strain recovered or suffered, a boost / setback / upgrade on someone's next check, Prone, and the weapon-quality conditions. Players spend advantage and triumph; threat and despair are the GM's.
    * Weapon quality automation. Cumbersome adds its difficulty when the wielder's Brawn falls short, Auto-fire is a tick box in the roll dialog, and the active qualities (Auto-fire, Linked, Blast, Burn, Concussive, Disorient, Ensnare, Guided, Knockdown, Stun, Sunder) can be triggered from Spend Results. Extra hits from Auto-fire and Linked pre-fill the Hits field of Apply Damage, which also opens on strain for a Stun Damage weapon and on system strain for an Ion weapon against a vehicle. Qualities that only make sense against a body are not offered against a vehicle.
    * Character Pilot. A panel (token controls or Token HUD) that tracks a character's action and maneuvers for the turn and puts Aim, Guarded Stance, Take Cover, Stand Up, Assist, Draw / Holster, weapon attacks and End Turn one click away, with GM tools for the targeted token (`game.ffg.CharacterPilot.open()`).
    * Combat Carousel. The round's initiative slots as a strip along the top of the canvas, with a Claim button on the open slot. Each user can collapse it.
  * Additional Defence Skills (Configure Settings): any skill can be set to face a target's Melee or Ranged Defence when it is rolled with a token targeted, for Force power skills and custom combat skills.
  * "Next Check" statuses now stack without any module: a second Boost Next Check raises a count on the existing status instead of being lost. With Status Icon Counters installed the count is the module's own badge.
  * New Cover (+1 ranged defence) and Guarded Stance (+1 melee defence, a setback on the character's own combat checks) statuses.
  * Items can be given from an inventory row's right-click menu ("Give to..."), and the recipient list puts the characters of players who are online first. The handshake button on inventory rows can be hidden per actor with the new "Show Trade Icon" sheet option.
* Fixes:
  * A stacked item's inventory row holds four controls (split, give, edit, delete), which did not fit the actions column, so that row's quantity and equipped columns sat out from under their headers. The column is now wide enough whenever the give control is shown.

`3.0.1`
* Enhancements:
  * The Armour list on the Combat tab can be organized into named, collapsible tabs with drag-and-drop ordering, the same way the Gear, Weapons, Talents and Abilities lists can (the folder icon in the list header). Each list keeps its own tabs.

`3.0.0`
* Enhancements:
  * A modified weapon or armour value in the equipment lists now shows where it came from. Hovering damage, critical, range, defence, soak or hardpoints lists each contribution - the item's own modifiers, its qualities, its attachments, the characteristic added to damage and any Skill Damage - on character, NPC, adversary and vehicle sheets.
  * Vehicle weapons can be dragged from one vehicle's sheet onto another's to copy them there, the same way weapons, armour and gear are copied between characters (the original stays put). Dropping one on a character is refused.
  * Item stacks can now be split. A divide button appears on any weapon, armour, gear, or cargo/storage row holding more than one, opening a dialog to peel off part of the stack (e.g. 7 stimpacks into 4 + 3) as a new sibling stack in the same inventory.
  * Players can now trade items directly. A "give" (handshake) button on weapon, armour, and gear rows lets a character send the item to another character; if the recipient is owned by another online player they get an accept/decline prompt and the hand-off happens peer-to-peer with no GM action required (falling back to the active GM for offline recipients or NPC/loot actors). Plain gear merges into a matching stack on arrival; weapons, armour, and customised/equipped items stay as distinct rows.
  * Ship and homestead cargo rows gained a "take" button to withdraw a chosen quantity into one of your characters, splitting the cargo stack as needed (relayed through the active GM when the cargo actor is GM-owned).
  * Stackable weapons (grenades, charges, spare power packs, etc.) can now have their quantity tracked from the inventory list. A new "Stackable (track quantity)" toggle in a weapon's Sheet Options adds an inline quantity +/- control to its weapon row; the column also appears automatically for any weapon whose count is already above 1. Encumbrance already scaled by weapon quantity, so counts now contribute correctly without opening the item sheet. The same toggle and inline quantity column are available for vehicle weapons (missiles, torpedoes, and other limited-count mounts) on the vehicle sheet.
  * Deleting an item from an actor sheet now asks for confirmation first, so an accidental click on the trash icon no longer instantly removes it. This can be turned off per-user via the new "Confirm item deletion" client setting.
  * Added a built-in Critical Injury / Critical Hit roller. Launch it from the "Roll Critical" button in the Items sidebar or the Destiny Tracker GM menu (or call `game.ffg.CriticalRollerFFG.launch()`). It populates results from world Item folders (or compendium packs) of `criticalinjury` / `criticaldamage` items, queries the user for the relevant modifiers (+10 per existing critical, +10 per rank of Lethal Blows, -10 per rank of Durable, +10 per Critical-rating activation, plus a free flat field), rolls 1d100 with those modifiers, and posts the matched critical to chat. Supports rolling two results and choosing between them. The roller does not apply results to actors.
  * Talents and Abilities gained the same "+" control the weapon, armour and gear lists have, adding a blank talent or ability to the sheet to be configured from its own item sheet.
  * The OggDude importer gained a "Skip Superseded Originals" option, on by default. A reworked data set cannot delete the stock specialization or Force power it replaces, only shadow it, so both used to be imported. A stock specialization is now skipped when no career still lists it and it is not universal, and a stock Force power when an authored power of the same name exists; talents and signature abilities are never filtered. On an unmodified data set every stock specialization is still on a career, so the option changes nothing.
  * Stealth is offered alongside Vigilance and Cool in the initiative dialog without having to be flagged "use for initiative" on each actor. A baseline skill is skipped for any actor whose skill list does not define it.
* Fixes:
  * Rolling a weapon sometimes rolled the bare skill instead of the attack (no weapon name, damage or crit on the card). The row was resolved by counting parent elements up from the click target, and a weapon row nests a second `.roll-button` inside the first, so a click that landed on the wrapper rather than the icon - its right margin, or the strip above and below the icon - resolved one level too high and dropped the weapon.
  * The Adversary rank badge no longer shrinks to a speck on large tokens. It was sized from the grid alone, so a 4x4 token got the same 1x1 badge (10% of its width instead of 42%); it now scales with the token's own footprint. Seven or more ranks drew no badge at all, because the clamp to the six shipped images ran after the filename was built. The badge is also cleared again when the setting is turned off or the ranks are removed, instead of being left painted on the token.
  * A second client editing wounds or strain no longer has the change reverted. Those fields are saved with the re-render suppressed so the damage track can repaint locally, but that option is broadcast and suppressed the re-render everywhere - leaving any other open copy of the sheet showing the old number, which submit-on-close then wrote back over the change (the token bar snapping back with it). Remote clients now re-sync those inputs, skipping any field being typed into.
  * Imported armour gave no soak or defence when worn, and imported careers and specializations granted no (or only some) career skills. The OggDude importer copied those stats into the item's (inherent) Active Effect after a fixed 50ms wait for the effect to be created, and silently skipped it whenever it lost that race - 99 of 112 armours and most careers/specializations in an imported compendium. The importer now waits for the effect; items heal themselves as they are dragged out of a compendium or have those stats edited by any means; and a migration (also `game.ffg.repairInherentStatEffects()`, which lists every item it changes in the console) repairs world items and items owned by player characters. Adversaries are deliberately left alone - their soak, defence and skills come from a stat block that already includes their gear, and the adversary importer leaves these effects at zero so armour is not counted twice. Repaired armour that is not equipped is switched off, so armour that was never worn cannot start adding soak.
  * Actor sheets returned nothing from `render()`, so `await actor.sheet.render(true)` resumed before the sheet existed, and an update-driven refresh landing within 100ms could swallow the render that was opening the sheet. Calls are now merged into one render and every caller gets the rendered sheet.
  * Closing a species, career or specialization sheet without changing anything wrote its (inherent) effect twice, every time, and a species briefly stored thresholds short by its own Brawn/Willpower in between. Effect writes on item save are now skipped when nothing differs.
  * The first open of a gear, armour, weapon or actor sheet no longer writes an empty options flag (several racing writes, including for players on their own items).
  * Removing a combatant from an encounter other than the one currently viewed did nothing, and creating a new encounter threw an error per combatant; both used the viewed encounter instead of the combatant's own. The removal handler can also no longer be left switched off by a delete that fails.
  * The skills list importer reloads the page after an import or reset again.
  * An item sheet that re-rendered while its window had no size (a hidden or minimised tab reports 0x0) remembered a width of 0 and then threw "'set' on proxy: trap returned falsish for property 'width'" on every later open until a reload - and because weapon chat cards built the whole sheet just to summarise qualities, those cards failed to render too. Sheets now only remember real sizes, and chat cards summarise qualities directly.
  * The actor item rules (one species and one career per character, critical damage only on vehicles, and so on) were registered by the first actor sheet opened, and only if no module had hooked item creation first - so in some worlds they never applied, and before anyone opened a sheet they did not apply either. They are now registered once at load.
  * Initiative could not be rolled for a combatant without a token, nor by anyone playing with the game canvas disabled (the roll silently did nothing), and the dialog title could read "Rolling Initiative undefined".
  * Data preparation is roughly twice as fast: item descriptions are rendered for display only when a sheet shows them, instead of for every item on every preparation. Minion and adversary token badges are no longer rebuilt on every frame of token movement.
  * XP purchases and refunds are much faster. Every talent, Force power upgrade, signature ability, item purchase, refund and XP grant used to switch the actor into edit mode and back just to read the base available XP, which disabled and then re-enabled every Active Effect on the actor and its items - 26 to 60 database writes and as many sheet re-renders per purchase. The base value is now read straight from the stored data: a tree purchase or refund takes 4 writes.
  * Swapping a character's species no longer wipes out their spent XP. Removing the old species subtracted its starting XP from the *effective* available XP (after purchases) and stored the result as the base, so every purchase was deducted a second time - replacing a 175 XP species with a 95 XP one on a character with 235 XP spent left them at -25 available instead of 210.
  * Attachment modifications that affect the character now apply. Attachments dropped from an OggDude import carry their modifiers but no Active Effects, so, for example, a Portable Plasma Shield gave no melee defence and Custom Fit removed no setback. Missing effects are now built when an attachment is installed; the 2.1.39 migration (and `game.ffg.repairInherentStatEffects()`) builds them for attachments already on world items and player characters' items, switched off unless the item is equipped and the modification active.
  * Equipping armour or a weapon no longer switches on the effects of optional modifications that were never installed: only the first modification of the first attachment was ever checked.
  * An attachment refused for lack of hardpoints no longer applies its modifiers anyway.
  * An item created and equipped in one go (by a macro, a module, or a quick click after a drop) could end up equipped but applying none of its modifiers. The drop handler and the equip handler each synced the item's effects across several awaited writes and ran side by side, so a stale "unequipped" write could land last. Effect syncs for an item now run one at a time against its current state.
  * Deleting a quality from an attachment that also has hidden modifications (such as the Actuating Module's two Damage +1 entries) deleted the wrong entry. The qualities list is a merged summary, so its row position was never an index into the modifications; the row is now matched by name.
  * [ROLL] tags in an owned item's description threw an error instead of rolling.
  * The Force power and signature ability purchase lists showed every entry twice when the world held a copy of a compendium item; the world copy is now listed once. Signature abilities also no longer treat an imported "false" tree node as learned.
  * Renaming a quality that is also one of an attachment's modifications (such as an imported "Unique Mod") no longer throws "Cannot convert undefined or null to object" and leaves the old name in place. Every save in an attachment's Modifications tab rebuilt its modifications from the form fields alone, dropping each one's id, type and Type setting - and, for a modification with no modifiers, its modifier list altogether, which the quality editor then choked on. The tab now keeps what its form does not show, and saving an entry it already stripped repairs it. The editor's window title also follows a rename instead of keeping the old name.
  * A typo in the Custom Status Effects setting no longer takes the whole system down. The warning for invalid JSON was raised during init, before notifications exist, which threw out of the error handler and aborted the rest of init - sheet registration included. The bad statuses are now skipped and the warning appears once the world has loaded.
  * The OggDude importer no longer empties career descriptions. Careers stripped the first line of the description twice, and whenever a later section header existed the second pass wiped everything. All importers now share one clean-up that drops only a leading name header ([H3] or [H4]) and leaves every other description exactly as the data set wrote it; a one-line weapon, vehicle or attachment description is no longer thrown away, armour loses the duplicated name header the other equipment already lost, and a paragraph break the old code happened to collapse is kept.
  * Imported specializations keep their category tags (they were written to a field that no longer exists and silently dropped), and source entries written as plain text (`<Source>User Data</Source>`) or as sibling `<Source>` elements are imported instead of discarded.
  * An imported vehicle attachment now costs the hardpoints its data names; it cost none until someone opened and saved it.
  * Weapon range adds up every modifier that changes it - its own, its qualities' and its attachments' - instead of only the last one, and an unrecognised base range is no longer snapped to the first band by an unrelated modifier. Remaining hardpoints count the ones granted by mods and attachments. A quality brought by an attachment shows all of its ranks rather than one, a soak quality on armour shows in the armour's own soak, and a modifier set directly on an unowned weapon or armour shows in the values on its own sheet. (Display only: owned items, rolls and character totals are unchanged.)
  * A weapon or armour quality with more than one rank now scales every change of its Active Effect (Defence, for one, covers both melee and ranged; only melee was scaled), and by the quality's own rank - it previously also counted the ranks of same-named modifications on attachments, which carry their own effects.
  * Removing a combatant no longer drops initiative claims. Its own claim was found by reading the tracker's rendered rows, so with the tracker not on screen it was missed: the claim was left pointing at a deleted combatant, and a claim someone else held on the removed combatant's slot was lost instead of moving to the replacement slot. Both are now read from the encounter's claim data.
  * "Remove Last Slot" keeps a claim on the last slot with whoever made it (it used to hand the replacement slot to itself), builds a generic replacement when the last slot was a generic one (an actor-less slot had no side, and the tracker skipped it), and no longer rolls the encounter into the next round when the turn was on the last slot - which also left that round's claims behind.
  * Talents, specializations and signature abilities dropped onto a specialization, career or species sheet land on the sheet they were dropped on. With two sheets of the same type open, drops went to the first one opened.
  * Buying a Signature Ability for a character with no career says a career is needed, instead of failing with a console error.
  * Dragging an owned weapon onto the hotbar makes an "Attack with" macro again (it threw on an undefined variable), and core no longer builds a second macro for a drop the system has already handled.
  * The "Base Ability" label on a signature ability sheet stops short of the header buttons instead of running underneath them, and hidden button labels on Force power, signature ability and specialization trees no longer catch clicks.
  * Upgrade descriptions on Force power and signature ability sheets stop above the cost and the purchase/settings icons at the foot of each box (they scroll) instead of running under them, and the basic power's cost has a line of its own.
  * Installing an attachment checks the hardpoints the item has LEFT, not its total, so an item can no longer take on more attachments than it has room for.
  * Rolling initiative for a vehicle works with a world's own crew roles. Only a role named exactly "Pilot" was looked for, so with roles such as "Driver / Pilot" or "Space Pilot" the vehicle's own data (which has no skills) was used and the roll threw "Cannot read properties of undefined (reading 'Vigilance')". The roll now uses whoever holds the Initiative crew role from the Crew settings, then a "Pilot", then any crew role that uses the vehicle's handling - the one whose skill suits the vehicle (space or planetary) when there are several. A vehicle with none of these says so instead of failing.
  * Base Force powers, signature abilities and specializations bought with the sheet's purchase buttons can be refunded from the XP log, and so can specializations bought by drag-and-drop. Only drag-and-drop Force powers and signature abilities used to carry the refund data, so the rest showed no refund button; purchases already in the log get the button too. A specialization is refunded like the others: its XP comes back and it is removed, but not while any of its talents is still learned.
  * A weapon with no Critical rating (0, shown as "—") no longer gains a rating of 1 as soon as any attachment is installed. The "never below 1" rule was applied once per attachment; it now runs once, after every quality and attachment, and only for weapons that have a rating. This also corrects the rating on the weapon's chat card and the Apply Crit eligibility check.
  * Species created with their characteristics already filled in - every species the OggDude importer makes, and any made by a macro or module - carried their wound and strain thresholds twice, with the wrong values, and a character they were dropped on got roughly double (a wound threshold of 22 instead of 11). They are now built with one change per stat, and a species still carrying the duplicates is rebuilt from its own stats when it lands on a character. Species edited through their sheet were not affected.
  * The species repair (`game.ffg.migrateSpeciesInherentEffects()`) works again. It failed on every species with a ReferenceError and repaired nothing, and on V14 it would have rewritten every species on every run even when nothing had changed.
  * Actor sheets render faster: every render built the sheet's entire context once per skill row - about 35 times - just to draw the skill dice previews.
  * A modifier added to a weapon, armour or gear a character is carrying but has not equipped no longer applies until the item is equipped.
  * Exporting the XP log no longer strips the refund link from skill and characteristic purchases. It deleted each entry's id from the live log, so their refund buttons disappeared - for good once the log was next saved. Importing a file that is not an XP log now reports an error.
  * Picking a sound in the roll dialog for a weapon that had been rolled before no longer stops the roll (saving the sound threw); the sound is remembered on the weapon itself rather than on the actor.
  * The Group Manager's Obligation and Duty tables list the characters' Obligation and Duty items again. They read an old field the data model no longer has, so both tables were empty and every roll reported nothing triggered.
  * Cancelling or closing the initiative dialog no longer leaves whatever asked for the roll waiting forever.
  * Unticking a minion group skill sets its rank to 0 instead of -1 (or a blank), and the stored count of living minions is a whole number.
  * Setting a character's Willpower from a macro or module with a text value ("3") no longer turns the strain threshold into text (a threshold of 10 became "103"), and clearing the Brawn box no longer writes an invalid wound threshold.
  * Opening an actor sheet no longer writes the edit-mode flags every time - two database writes per actor per session, and an error for a player who can only view the actor - and no longer switches off another user's edit mode. An edit mode left behind by a reload is still cleared.
  * Chat messages are re-rendered for dice symbols only when they contain some. This speeds up loading the chat log, and the system no longer throws away listeners other modules add inside a message.
  * A weapon chat card shows an encumbrance, price or rarity that attachments bring down to 0 as 0 rather than the base value.
  * Buying or refunding talents and Force power upgrades works on an unlinked token's actor (its owner was looked up by the scene's id).
  * An item carrying a modifier row with no target (left by the pre-2.1.40 modifications editor) no longer aborts its drop onto an actor, and a quality with no modifiers no longer throws after a weapon or armour save.
  * The OggDude importer labels the Motivations entry properly instead of showing a raw localization key, dice pool tooltips no longer throw on a modifier source they do not recognise, and a player loading a world the GM has not opened since the last update no longer hits an error at the end of loading.
* Removed:
  * The character creation wizard (the Actors-directory button, its window, templates and player-to-GM socket requests), along with the settings only it used: default obligation, duty, morality and credits, maximum rarity, restricted items, and the background, obligation, species, career, motivation and item compendium lists. The specialization, signature ability, Force power and talent compendium settings stay, since the character sheet's purchase buttons use them.

`2.0.3`
* Enhancements:
  * Signature Abilities and their upgrade nodes can now be refunded, matching the existing behavior for Talents, Skills, and Force Powers (refundable from the item tree, the actor sheet, and the XP log; node refunds are blocked when they would orphan a connected upgrade)
  * Strain, Hull Trauma, and System Strain can now be set above the threshold on tokens ([#2177](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2177))
* Fixes:
  * Fixes an issue where edit mode can get stuck on and require a reload to fix ([#2202](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2202))
  * "Rival" and "Nemesis" default images are now swapped (to their appropriate setting!)
  * The PC Wizard no longer spams a trillion temporary actors ([#2183](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2183))
  * The PC Wizard now properly sets starting/total XP and generates entries in the XP log ([#2178](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2178))
  * Fix for Talents granting their modifier when dropped onto a Specialization regardless of learned status ([#2203](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2203))
  * Encumbrance threshold now updates when manual edits to Brawn are applied ([#2197](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2197))
  * Re-importing data without also loading skills no longer automatically fails ([#2196](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2196))
  * Vehicle and Force Power sheet content heights have been corrected - they now use all available space instead of including a large amount of deadspace at the bottom ([#2194](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2194))
  * Character sheets have had their main details block slightly rearranged and had the styling slightly improved ([#2187](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2187))
  * Characteristic mods are now properly created when importing items (requires a re-import to apply) ([#2193](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2193))
  * Characteristic-based weapons now get their base damage correct without having to open/close the item sheet ([#2180](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2180))
  * Fix for Armor Soak mods not applying correctly (note that the mods will need to be re-created for the fix to apply) ([#2191](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2191))
  * Fix for weapons not receiving dice modifiers from Modifiers installed on Attachments ([#2179](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2179))
  * Hide tabs on sheets when a player has a limited view to it ([#2161](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2161))
  * The edit button is no longer shown for talents from specializations (which cannot be edited) ([#2143](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2143))
  * Correct opening Talent information for custom Specializations ([#2144](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2144))
  * Update Mod value for Career Skills to be a checkbox ([#2146](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2146))
  * Obligation/Motiviation headers are no longer smushed ([#2192](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2192))
  * Unscoped CSS in the system is now properly scoped to only impact system assets ([#2190](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2190))

`2.0.2`
* Fixes:
  * the PC wizard now works for non-GMs ([#2165](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2165))

`2.0.1`
* Fixes:
  * Correct armor and weapon encumbrance not applying to actors ([#2159](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2159))

`2.0.0`
* Enhancements:
  * Foundry v13 support!
  * Suppressing AE popups from items equipping
  * Weapons now have an ammo option, fantastic for Grenades and Launchers! ([#1984](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1984))
  * Specializations can now be set as universal via their sheets ([#2028](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2028))
  * Item sources can now be added and removed ([#2028](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2028))
  * Item and actor tags can now be viewed, added, and removed ([#2028](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2028))
    * These tags can be used by macros and will be used by the Enhancements module
  * Expanding talents on actor sheets or sending to chat now displays the long description instead of the short ([#2029](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2029))
  * Added "Active Effects" tab to character sheet ([#2060](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2060))
  * Added the ability to export/import XP log ([#2050](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2050))
  * Allow gear to have modifiers which impact actors ([#2058](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2058))
  * Allow setting images for Force Powers and Signature Abilities ([#2076](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2076))
  * Added a player character creation wizard ([#1974](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1974))
  * Added two tours to explain the system - one for basic sheet use and one for Edit Mode ([#1987](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1987))
  * Specialization, force power, and signature ability pages update the color of connections from learned talents/upgrades ([#2064](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2064))
  * Medical item flag, which allows to do less actions in order to use stimpack/droid patch: increases stimpacks usage, decreases the current healing item's quantity, applies proper amount of healing to actor's current wounds) ([#2113](https://github.com/StarWarsFoundryVTT/StarWarsFFG/pull/2113))
* Notes:
  * The OggDude _Character_ Importer has been retired ([#1988](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1988))
    * The _Data_ importer is still supported and is still recommended to import things like species, specializations, and items
* Fixes:
  * Fix armor adjusted values was not considering all modifiers for soak, defence and encumbrance ([#1991](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1991)
  * Fix species talents/abilities being added/removed by each player online leading to duplicates if GM is online. ([#1832](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1832))
  * Fix for defence not applied during combat checks as setback dice ([#2009](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2009)()
  * Fix for defence mods to distinguish between melee and ranged ([#1985](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1985))
  * Fix uncontrolled active effect messing with actor stats while in Edit Mode - disable any change instead of the base stats ([#1976](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1976))
  * Fix for handling wasn't affecting piloting pool ([#1983](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1983))
  * Fix defence and soak is not applying from armour if created within actor sheet ([#2011](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2011))
  * Fix characteristics not applying damage to item
  * Bump dice simulation library version to bring in a fix where two dice faces were wrong
  * Mods and Modifiers can now target custom skills on actors ([#1973](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1973))
  * Imported species now correctly set Encumbrance without having to open/close them ([#1982](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1982))
  * Fix for inability to add a modifier to a talent after creating it, closing the sheet, and re-opening it ([#1972](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1972))
  * Fix vehicle sheets not opening if skill is missing from assigned crew ([#1978](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1978))
  * Max characteristic setting is now properly enforced when manually editing sheets ([#1994](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1994))
  * Purchasing a talent in a specialization now properly activates any modifiers for tha talent
  * Manually adjusting XP can be submitted with the enter key ([#2036](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2036))
  * Fix for AEs on items dragged onto actors being active despite the item not being equipped ([#2037](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2037))
  * Fix for editing specialization top description not showing current text ([#2041](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2041))
  * the OggDude Dataset importer now uses custom default images if images are not provided ([#2044](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2044))
  * Removed the `Stat All` modifier option, which was a union of `Stat`, `Weapon Stat`, `Vehicle Stat`, and `Amor Stat` ([#1986](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1986))
  * Fix universal specializations costing more XP when purchased via drag-and-drop ([#2057](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2057))
  * Moving items from a token to an actor will no longer remove the item from the parent actor of the token ([#2067](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2067))
  * Fix for Force Power upgrades sometimes being purchasable despite not having enough XP ([#2074](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2074))
  * XP granted by species is now removed if the species is removed ([#2083](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2083))
  * Fix various stats on an actor changing when Edit Mode is enabled and >1 person has the sheet open
  * Removing a species now removes associated Abilities
  * Drag-and-dropping a talent onto an actor in Genesys now prompts to spend XP
  * Macros coming from Compendiums will no longer generate an error and fail to copy
  * Drag-and-dropping items from an actor sheet now preserves Foundry-native information ([#2117](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2117))
  * Qualities on attachments are now properly transferred to items when the attachment is drag-and-dropped to an item ([#2125](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/2125))
  * Popped-out elements are no longer set to max height ([#1714](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1714))

`1.910`
* Fixes:
  * Correct XP manual adjustment bug ([#1948](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1948))
  * The chat Dice Roller now works again ([#1951](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1951))
  * Remove sheet v1 for Actors and items, as it's not being supported and can actively that actor/item ([#1950](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1950))
  * The importer now correctly processes Die modifiers, fixing talents (especially on species) ([#1957](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1957))
    * Note that this requires a re-import of the species and talents
  * Imported Species now apply characteristics to Wounds and Strain thresholds without having to open + close them once ([#1955](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1955))
    * Note that this requires a re-import of the species
  * Vehicle sheets no longer break when a crew member has been deleted ([#1959](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1959))
  * Force Dice Boost now accounts for the full Force Rating ([#1949](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1949))
  * OggDude data imports now default to deleting existing compendiums (most updated import logic relies on the compendiums not existing) ([#1964](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1964))
  * Actor sheets should no longer go wild when manually adjusting XP ([#1954](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1954))
  * Fixed a strange bug where XP would sometimes plummet to -20 and total would become null
  * Custom statuses are no longer defined in the _drawbar function (whoops lol)

`1.909`
* Features:
  * New default images have been added for common items and actors!
    * These images have been commissioned specifically for this system
    * Please check out the artists work if you like the icons! `DistraKit` [on Twitter](https://x.com/DistraKit)
  * Stamina bars now indicate when a threshold has been exceeded! ([#1912](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1912))
  * Force Dice can now be added to the Initiative roller ([#1915](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1915))
  * The Dice Pool window now shows likelihood of success for the roll (this is configurable and defaults to only GMs)
  * You can now define additional status effects to apply via the settings menu ([#1941](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1941))
* Fixes:
  * Vehicle stats can now be edited when edit mode is enabled ([#1896](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1896))
  * Removed the Active Effect from XP Adjustments to make them the same as XP Grants ([#1909](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1909))
  * Encumbrance is now properly calculated as Brawn + 5 ([#1921](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1921))
  * Career Skills from imported Careers and Specializations applies without having to open/close item once ([#1903](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1903))
  * Buying a rank in Brawn now properly increases Soak as well ([#1905](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1905))
  * Adding a Mod to an attachment on a Weapon no longer duplicates the mod ([#1838](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1838))
  * Custom skills can now be set as Career Skills by Careers / Specializations ([#1907](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1907))
  * `Skill Force Dice` modifiers now dynamically read the Force Dice pool (they still accept a number, it's just ignored ([#1890](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1890))
  * GMs granting XP no longer sends available XP plummeting like the younglings who trusted Anakin ([#1899](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1899))
  * Fix for dragging talent onto Specialization not properly persisting the Ranked property ([#1938](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1938))
  * Further improved migration of worlds made before 1.907

`1.908`
* Fixes:
  * Correct several bugs in the world migration code for `1.907`

`1.907`
* Features:
  *  [Active Effects](https://foundryvtt.com/article/active-effects/) have been implemented. This means it's now possible to make changes to actors with status effects - [even custom ones](https://github.com/StarWarsFoundryVTT/StarWarsFFG/wiki/Creating-New-Statuses)!
  * New built-in status effects for single-use boost/setback dice, staggered, disoriented, and staggered
  * End-to-end tests for new functionality are in place. Hopefully, this will reduce bugs going forward ([#1837](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1837))
  * Add Force Power Roll button ([#1827](http://overlord.wrycu.com:12121/game))
  * Added support for universal specializations (requires a re-import of the data) ([#1778](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1778))
  * Noted that Oggdude _character_ importer is deprecated and is likely to result in stat mismatches
  * Career skills now have first-class support and can be set without using modifiers! ([#1861](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1861))
  * some XP purchases made going forward can be refunded ([#1809](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1809))
* Fixes:
  * Talent modifiers on specializations are now properly cleaned up when a new talent overrides an old one
  * Force powers, signature abilities, and specializations now use a unified UI to editing upgrades/talents on their sheets ([#1828](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1828))
  * Dragging a talent onto a specialization now properly copies the state of forceTalent, conflictTalent, and Ranks ([#1805](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1805))
  * Modifier options are now unified: the same options are presented, regardless of actor, mod, or attachment type ([#1800](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1800))
  * Vehicle images are now properly capped at 200 px high ([#1807](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1807))
  * The custom combat tracker now supports using the `secret` token disposition ([#1813](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1813))
  * It's now possible to remove an actor from the custom combat tracker even if no slots have been claimed this round
  * Corrected translations not occurring for Initiative mode and group manager PC list mode ([#1814](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1814))
  * Corrected default item names when created in actors ([#1815](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1815))
  * The crew role update button is now localized ([#1822](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1822))
  * The Popout modifier window now has a scrollbar! You can now see the giant modifier list directly on force powers ([#1824](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1824))
  * Fix for talent send-to-chat not working if the talent came from a specialization ([#1819](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1819))
  * Update "Not enough XP" language to be more generic ([#1820](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1820))
  * A limited subset of qualities now have dice mods created upon import ([#1836](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1836))
  * Actors who roll a `0` for initiative no longer continue to show a prompt to roll initiative ([#1865](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1865))
  * Fix for removing actor before combat starts - the slot is no longer retained as a generic slot and is deleted ([#1864](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1864))
  * Prevent duplicate Hook activation on Actor sheets ([#1818](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1818))

`1.906`
* Features:
  * Compendiums have been migrated back to world compendiums (from system compendiums) ([#1794](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1794))
    * This means they will not be deleted every update _after this one_
    * Once again: **THIS UPDATE WILL DELETE ALL SYSTEM COMPENDIUMS**
  * Attachments now actually work! ([#1215](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1215), [#1768](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1768))
  * Item qualities, upgrades, etc now use tooltips instead of a fake item window when sent to chat
  * You can now adjust token wounds above the threshold ([#1769](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1769))
  * Token bars now display wounds above threshold and most colors are configurable ([#1769](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1769))
  * You can now kill a minion or minion group directly from their sheet with a single click! ([#1744](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1744))
  * Add derived stats of strainOverThreshold, woundsOverThreshold, hullOverThreshold, and systemStrainOverThreshold to actors (for things like Bar Brawl) ([#1781](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1781))
  * You can now provide a reason for manual XP adjustments ([#1630](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1630))
  * Users with limited view access on Nemesis actors can now view the bio. (GMs can hide content by using the `secret` block in the Bio) ([#1774](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1774))
* Fixes:
  * Remove usage of deprecated `math.clamped` in favor of `math.clamp`
  * Fix skill roll sometimes showing a pool of only 2 difficulty when clicked ([#1763](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1763))
  * XP Spending now uses a generic symbol instead of a dollar sign ([#1732](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1732))
  * Fix for skill-roll macros not being created on drag-and-drop into macro hotbar ([#1786](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1786))
  * Prevent abilities on species from duplicating when the importer is run more than once ([#1721](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1721))
  * Do not import item name in the description of the item ([#1795](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1795))
  * Do not include base mods in weapon description when running the importer ([#1795](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1795))
  * Unranked unique mods are now properly imported without ranks ([#1795](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1795))
  * Correct talent ownership bug ([#1773](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1773))
  * Show error if a non-custom skill is removed from actor ([#1571](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1571))
  * Update wording of `Dice Theme` setting to more accurately reflect what it changes ([#1795](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1795))

`1.905`
* Fixes
  * Hotfix for inability to roll dice with modifiers (e.g. critical injuries)

`1.904`
* Features:
  * Optionally include GM Characters in the Group Manager ([#1680](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1680))
  * Add EditorConfig settings
  * Add basic Eslint config
  * Alphabetize species, careers, specializations, signature abilities, and force powers on actor sheets ([#1723](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1723))
  * A notification will be generated if all system compendiums are empty ([#1693](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1693))
  * The importer now has a "select all" so you don't have to click each item individually ([#1724](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1724))
  * Add long description for talents and move sources out of description for all items ([#1640](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1640))
  * Weapon "special" field moved to the configuration tab ([#1715](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1715))
* Fixes:
  * Apply Force Powers upgrades to character ([#1542](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1542))
  * Imported skill modifiers have better formatted attributes key names ([#1663](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1663))
  * Updated Spanish localizations
  * Updated French localizations
  * Retain token settings when copying actors ([#1673](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1673))
  * Non FFG Dice rolls with multiple terms are accepted again ([#1664](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1664))
  * Escape menu toggles in the normal way again ([#1670](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1670))
  * Force Power: Empty mod list doesn't reset basic force power anymore ([#1669](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1669))
  * Updating a talent from a specialization tree updates the tree ([#1643](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1643))
  * Force Power: Import basic force power mods ([#1686](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1686))
  * Get embedded item data from `system` variable instead of root
  * Use correct type when importing a Force Boost mods ([#1687](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1687))
  * Item attachments' mods use parent item mod type when present ([#1624](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1624))
  * Talent cost set when preparing tree instead of template ([#1704](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1704))
  * Qualities are linked to parent item ([#1612](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1612))
  * Assign correct modifiers type to armor: "armour" instead of "armor" ([#1697](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1697))
  * Remove Destiny Tracker hardcoded size, allowing it to grow and shrink when font size is changed ([#1688](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1688))
  * Assign correct modifiers type to armor: "armour" instead of "armor" ([#1697](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1697))
  * Skill purchases on actors now work via the dollar sign again ([#1713](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1713))
  * Use defense when building pool bug ([#1603](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1603))
  * Allow to set challenge dices when create a dice pool.
  * Allow zero as a valid value when updating vehicle stats ([#1717](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1717))
  * Replace deprecated Document.createDocuments calls with Document() constructor ([#1683](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1683))
  * Problem with Destiny Roll ([#1730](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1730))
  * Show removed setback dice icons and optionnally remove them from all rolls ([#1720](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1720))
  * Problem with rolling of standard dice ([#1731](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1731))
  * Allow weapon status check for dice roll also for shipweapon
  * Blind GM rolls are now properly hidden from players ([#1712](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1712))
  * Properly use Genesys story points when the theme is set to Genesys ([#1711](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1711))
  * Stop using deprecated `select` Handlebars helper ([#1632](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1632))
    * Note that the same _code_ is in use, it is just no longer using the built-in (and deprecated) version
  * Correctly show claimed slot combatants in combat tracker ([#1703](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1703))
  * Combat tracker no longer spawns infinite combatants under certain conditions ([#1733](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1733))

`1.903`
* Features:
  * Updated "item cards" to match the Mandar theme
    * This change includes many minor improvements to the cards, such as showing damage on weapons and purchased talents on specializations
  * Generic slot combat tracker: The action to take when removing a combatant is now configurable. This is in place of the previously-confusing (and quite annoying) behavior where you had to claim a slot in order to remove a combatant
  * Dragging-and-dropping items on actors now prompts for spending XP to purchase that item ([#1588](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1588))
  * XP spending now consistently uses a dollar sign to trigger spending instead of the various methods it previously used ([#1629](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1629))
  * Settings have been refactored to be more organized and easier to navigate ([#1639](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1639))
  * Destiny point flipping is now themed ([#1658](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1658)
  * Set default token settings when creating new actor ([#1652](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1652)))
* Fixes:
  * Includes species characteristics bonus when calculating characteristic upgrade cost ([#1638](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1638))
  * Specializations: Talents are now correctly looked up in compendium ([#1642](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1642)))
  * Generic slot combat tracker: Removed "unused" slot checking (on combatant defeat) as they would sometimes lead to actors being unable to act
  * Weapon `special` text now properly renders dice icons ([#1625](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1625))
  * Species without ability don't cause an error preventing their talents from being loaded anymor ([1641](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1641)))
  * Specializations: Embedded talents are now correctly linked to their compendium ([#1650](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1650)))
  * Vehicle `Pilot` role now works for Genesys ([#1597](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1597))

`1.902`
* Features:
  * Modified the Specialization sheet; moved the XP cost off of the talents, changed the appearance of talent connections, and improved how the sheet scales when the window is resized.
  * Increased the default size of the popout editor (e.g., used for editing the description of a Specialization)
  * Purchase improvements
    * Grouped specializations in selection popup by in and out of career
    * Grouped force powers in selection popup  by required force rating
    * Spending XP now whispers the GM to notify them (this can be disabled in the system settings)
  * Manual XP adjustments now result in an entry in the XP log
  * Max characteristic and skill ranks are now configurable ([#1532](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1532))
* Fixes:
  * Removed the "purchase" context menu option when editing a Specialization that is not attached to a character
  * Improves nested tag formatting (e.g., allows for strings like `[B]Average ([di][di]) Skill[b]` to properly render)
  * Purchasing force powers now looks at the correct attribute (it should no longer claim you are not strong enough in the force for powers!) ([#1584](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1584))
  * Vehicle weapon images now have a max width of 500px (up from 130px) ([#1576](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1576))
  * Fixed talent descriptions not showing up on specializations after being dragged-and-dropped ([#1573](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1573))
  * Fixed destiny pool roll not populating in tracker ([#1592](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1592))
  * Specializations no longer take forever to open ([#1593](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1593))
  * SWA import now properly imports ranked talents ([#1572](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1572))
  * SWA import no longer improperly matches the wrong talents in rare occasions
  * Characteristic XP cost is now calculated excluding any boosts from modifiers ([#1594](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1594))

`1.901`
* Features:
  * Added a sheet option to disable Force Pool on Rival and Nemesis actor sheets ([#1502](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1502))
  * The importer will no longer include every source as a header element, making it easier to read
* Fixes:
  * Fixed a bug where item qualities sometimes showed "you do not have permission to view this item" for non-GMs ([#1552](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1552))
  * Fixed changing skill characteristics not working ([#1550](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1550))
  * Skill descriptions are now properly imported ([#1551](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1551))
  * Talents from species no longer multiply ranks when combined with purchased talents ([#1540](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1540))
  * Fixed a bug where some text disappeared from descriptions ([#1559](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1559))
  * Fixed a bug where paragraph tags did not properly result in new lines
  * Creating combat via the group manager now works again ([#1545](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1545))
  * Removing initiative slots from combat now works ([#1545](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1545))
  * Soak can now go below the Brawn value if auto-calculation is turned off ([#1371](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1371))
  * Imported Vehicle improvements ([#1537](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1537)):
    * Navicomputer is now imported
    * Hyperdrive primary is set to null if no hyperdrive is installed
    * Hyperdrive secondary is imported (and set to null if no hyperdrive is installed)
  * `system.json` no longer generates warnings ([#1538](https://github.com/StarWarsFoundryVTT/StarWarsFFG/issues/1538))
  * Weapon-on-actor macros now work with the Enhancements module animations ([enhancements module #202](https://github.com/wrycu/StarWarsFFG-Enhancements/issues/202))

`1.900`
* Features:
  * Support for FoundryVTT v12
    * Compendiums are now system defined. This means they cannot be deleted, but was required for the v12 migration
  * **Characters / Nemesis / Rivals / Minions**
    * All actor sheets now default to v2 (they can still be manually changed back to v1)
    * v2 sheets: Critical injuries are now in a dedicated tab
    * Characters: Players can now buy levels in characteristics by clicking the characteristic name
    * Characters: XP available/total moved to XP log tab
    * Characters with v2 sheets: Obligation / morality / conflict moved to a dedicated tab
    * Nemesis / Rivals / Minions: Abilities created during the SWA import process are now created as "Ability" items instead of populating in the biography section
  * **Vehicles**
    * Overall tab layout updated
    * Vehicles can now be classified as "space" or "not space"
      * This data is automatically included when the importer is run
    * A single, dedicated "pilot" role was created which selects the appropriate skill based on how the vehicle is classified ("space" or "not space")
    * You can now roll a vehicle weapon using a crew member from that weapon
    * Crew selection is now a multi-select dropdown instead of requiring you to drag-and-drop the same actor multiple times
    * Dragging crew onto vehicles now prompts for the initial role selection, instead of assigning "(none)"
    * Defense silhouettes are now customizable
      * This data is automatically included when the importer is run
  * **Items**
    * All item sheets now default to v2 (they can still be manually changed back to v1)
    * Signature abilities can now have required specialization upgrades defined
      * This data is automatically included when the importer is run
      * If defined on a signature ability, attempting to purchasing it checks if the required specialization upgrades are purchased
    * Purchasing Force Powers now checks the required force rating
    * Species can now have starting XP defined
      * This data is automatically included when the importer is run
      * Dragging a species onto a player character grants the starting XP
    * Species can now include abilities to grant the actor they are added to
      * This data is automatically included when the importer is run
    * Obligations and duties may now have notes set on them
      * This data is automatically included when the character importer is run
  * **Combat**
    * The target's defense dice are now added if you target it (this is configurable per-client)
  * **Importer-specific changes**
    * The importer now includes categories from the source dataset intended for programmatic interpretation, e.g. the Holdout Blaster is tagged with "Blaster Pistol", "Holdout blaster", "Blaster", "Pistol", "Ranged"
* Fixes:
  * **Characters / Nemesis / Rivals / Minions**
    * Corrected tooltip for equipped/unequipped gear (and localized it)
    * Fixed a bug where talents displayed blank
    * Fixed a bug where attempting to view a talent on a specialization tree did not open anything
    * Swapped "melee" and "ranged" defense to match the printed books
    * Nemesis / Rivals / Minions: Removed ability to buy skill ranks
    * Characters: Added a check for sufficient XP for purchasing Signature Abilities and Force powers
    * Characters: The buy talent button on specializations no longer disappears when buying >1 talent at a time
    * Characters: "Fix" purchasing skills at the bottom of the skill list by adding a dedicated purchase button
    * Characters: The XP log no longer shows an edit button, as it is currently read only
    * Characters: Fixed a bug where talents directly granted to an actor (i.e. not via a specialization) did not appear on the first opening of the character sheet each load
    * Minions: Show "group skill" instead of "career skill"
  * **Vehicles**
    * Vehicle mods are now imported as the correct type (ship mods)
  * **Items**
    * Sending a signature ability to chat now includes purchased upgrades
    * Fix overflowing "special" field on weapons in Mandar theme
    * Correct default Signature ability height so the bottom isn't ever-so-slightly cut off
    * The "talent" tab on species items now uses the talent icon instead of the configure icon
    * The "item modifier" item type has had the description height corrected
  * **Combat**
    * Fixed double-slot-claim bug in the combat tracker
    * Fixed a bug preventing removing combatants from combat
    * Fixed a bug  where removing a combatant would un-claim another slot
    * Fixed a bug where removing a combatant from the canvas would not properly update the tracker
  * **Importer**:
    * Career data (signature abilities, specializations) is now properly set when the OggDude importer is run with existing compendiums
    * Re-running the importer no longer duplicates weapons on vehicles
    * Vehicle images are now imported when "vehicles" are imported
  * **Misc**
    * Granting XP to the entire group now updates the XP logs for those players (previously, only single-actor grants updated the log)

`1.809`
* Features:
  * You can now (optionally) spend XP! See [the wiki](https://github.com/StarWarsFoundryVTT/StarWarsFFG/wiki/new%E2%80%90features%E2%80%90v1.809#xp-spending) for more info
  * Added actor types for Nemesis and Rival
  * Weapons can now have stat mods (permitting setting e.g. the `defensive` quality)
  * Initiative rolls can be upgraded
  * Actor dice pools now show fixed results
  * `Remove setback dice` is now shown on crew dice pools
  * Wounds and stats are set as the default stats for tokens
  * Gear, weapons, and armor can now hide the `price` and `rarity` fields (via sheet options)
  * Macros are now created with the image of the item and can be created to display items
  * Specializations and signature abilities can be associated with careers (see "new importer features" below)
  * Signature abilities now have a base cost (see "new importer features" below)
  * Species can now include talents (see "new importer features" below)
  * New importer features:
    * Species talents are now set
    * Career specializations and signature abilities are now imported
    * Signature ability base cost is imported
    * Force power base cost and minimum force rating is imported
    * SWA importer imports actors as Nemesis/Rival/Minion as appropriate
* Fixes:
  * Corrected dice images for Genesys not properly embedded in Journals
  * CSS:
    * Reworked scroll heights for most sheets
    * Reworked name centering for most sheets
    * Fixed giant dice in expanded roll card in the Mandar theme. Again.
  * Importer improvements:
    * Ship attachments are now set to the correct item type
    * Misc qualities on weapons/armor are now imported properly
  * Improved GM detection for combat events
  * Fixed expanding items with `null` item qualities (e.g. expanding a weapon on an actor sheet)
  * Fixed viewing item qualities with HTML elements in them
  * Fix for non-GMs being unable to open some item qualities
  * Fix for drag-and-drop items from compendiums not working until the item sheet was opened at least once
  * Fixed a bug for adversary levels above 5 not showing up
