# Star Wars FFG — DataModel layer

This folder adds faithful Foundry DataModels for every Actor and Item subtype.

## Files
- `actor-models.js` — `AnyField`, the shared `FFGTypeModel` base, and the 6 actor models.
- `item-models.js` — the 20 item models.
- `index.js` — `FFG_ACTOR_DATAMODELS` / `FFG_ITEM_DATAMODELS` registration maps.

All three were **generated** from a `template.json` that is gone since 6.0.23 (the document types are listed in
`system.json`), so they cannot be regenerated: this folder is the only record of the schemas.
Fields added after the generation — `system.equippable.carried` on
armour, gear, shipattachment, shipweapon and weapon (2.1.34), `system.group` on vehicle
(vehicle minion groups), and the extra career skill slots (4.0.22): career `careerSkills`
runs `careerSkill0`-`careerSkill11` (was 0-7) and specialization `careerSkill0`-`careerSkill7`
(was 0-4). Code reads the slot count from the schema (`careerSkillSlots` in
`helpers/skill-keys.js`), so changing it needs no other edit. Any field a DataModel does not
declare is pruned from every document on its next save, so check this list before regenerating.

The same applies to the **talent/upgrade tree defaults** (`treeNodes` in `item-models.js`):
specialization `talents` (20 slots), forcepower `upgrades` (16) and signatureability `upgrades`
(8) each seed their grid with empty slots via `initial`. The original template shipped
those slots; the first generated models dropped them, which left newly created items with an
empty `{}` tree and threw in `ItemSheetFFG.getData` before the sheet could render. Keep the
`initial` factories on any regenerate. Note `SpeciesItemModel.talents` is a free-form map, not
an indexed grid — it must stay a bare `ObjectField()`.

## How it's wired
`modules/swffg-main.js` (init hook) sets:
```js
CONFIG.Actor.dataModels = foundry.utils.mergeObject(CONFIG.Actor.dataModels ?? {}, FFG_ACTOR_DATAMODELS);
CONFIG.Item.dataModels  = foundry.utils.mergeObject(CONFIG.Item.dataModels  ?? {}, FFG_ITEM_DATAMODELS);
```
To revert, remove those two lines and the import. (Reverting only restores behaviour
for future saves; keys already pruned by a save are not recovered — hence: test on a copy.)

## Design
- Fixed structures → typed `SchemaField` / `NumberField` / `StringField` / `BooleanField`.
- Dynamic maps (`attributes`, `skills`, `currency`, and the talent/upgrade trees) → `ObjectField`,
  so arbitrary keys are preserved rather than dropped.
- Free-form arrays → `ArrayField(new AnyField())` (pass-through element, nothing dropped).
- Numeric fields are nullable and clean numeric strings automatically.
- `FFGTypeModel.migrateData` defensively coerces any top-level ObjectField value that
  loaded as null/array/primitive back to `{}` so legacy data can't break cleaning.

## Before you trust it — test on a COPY of a world
1. Open a character, minion, vehicle, and homestead; confirm fields render and nothing blanks out.
2. Add a custom skill and a free-form attribute modifier; save; reload; confirm both persist.
3. Open a weapon/armour and a specialization with a populated talent tree; confirm qualities,
   attachments, and talent linkages persist.
4. Run the OggDude/SWA importer for one item and one actor.
5. Confirm the crafting module still creates items, and Active Effects targeting
   `system.attributes.*` / Mystic Alignment thresholds still apply.
6. Watch the console at world load for deprecation notices about the DataModels.

## Pre-flight prune scan (read-only)
`tools/datamodel-prune-scan.js` reports any stored keys the models would prune on next save.
Run it from a Script macro or the console:
```js
scanDataModelPruning();
```
A clean world reports zero prunable keys.

## template.json is gone (6.0.23)
Foundry V16 drops it. The type lists live in `system.json` (`documentTypes`), all field definitions live here, and code
that needs a type's defaults reads them from the registered model. The original full template is kept as
`template.full.json.bak`, for reference only.
