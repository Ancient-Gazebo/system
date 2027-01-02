/** One test for each bug found, so that none comes back. */
import { sleep, test, until } from "./harness.js";
import { HERO, duel, gunship, openSheet, roll, rootOf, windows } from "./play.js";

const load = (path) => import(`../modules/${path}`);

test("talents: a droid-only stun quality does not break the spending options", async (t) => {
  const { TalentAttacks, default: Default } = await load("helpers/talent-attacks.js");
  const Class = TalentAttacks ?? Default;
  t.ok(Class, "no talent attacks class");
  const source = await (await fetch("/systems/starwarsffg/modules/helpers/talent-attacks.js", { cache: "no-store" })).text();
  if (/\bTalentAutomation\./.test(source)) t.ok(/import [^;]*\bTalentAutomation\b[^;]*from/.test(source), "TalentAutomation is used but not imported");
});

test("substances: a second dose works as the first did", async (t) => {
  const { default: Substances } = await load("helpers/substances.js");
  const actor = await t.actor("character", { system: { characteristics: { Brawn: { value: 3 }, Agility: { value: 5 } }, stats: { wounds: { value: 0, max: 12 }, strain: { value: 0, max: 12 } } } });
  const poison = { name: "Test Poison", spec: { half: true, zero: ["Brawn"] } };
  await Substances.land(actor, { poison, failed: true });
  await sleep(100);
  t.equal([actor.system.characteristics.Brawn.value, actor.system.stats.wounds.max], [0, 6], "after one dose");
  await Substances.land(actor, { poison, failed: true });
  await sleep(100);
  t.equal([actor.system.characteristics.Brawn.value, actor.system.stats.wounds.max], [0, 6], "after two doses");
  const drug = { name: "Test Drug", spec: { during: { characteristics: { Agility: 1 } } } };
  await Substances.drug(actor, drug);
  await sleep(100);
  t.equal(actor.system.characteristics.Agility.value, 6, "Agility after one dose");
  await Substances.drug(actor, drug);
  await sleep(100);
  t.equal(actor.system.characteristics.Agility.value, 6, "Agility after two doses");
});

test("substances: a crafted medicine or poison does what it carries", async (t) => {
  const { default: Substances } = await load("helpers/substances.js");
  const actor = await t.actor("character", { system: { characteristics: { Brawn: { value: 3 }, Agility: { value: 3 } }, stats: { wounds: { value: 8, max: 12 }, strain: { value: 8, max: 12 } } } });
  const at = () => [actor.system.stats.wounds.value, actor.system.stats.strain.value];
  // its own record goes before the book's poison of the same name
  const neurotoxin = await t.owned(actor, "gear", { name: "Neurotoxin", flags: { starwarsffg: { substance: { kind: "poison", spec: { difficulty: [4, 4], critName: "Hamstrung" }, extras: { strain: 2, weakening: 2, weaker: 1 } } } } });
  const own = Substances.profile(neurotoxin);
  t.equal([own.kind, own.spec.difficulty, own.spec.wounds ?? 0], ["poison", [4, 4], 0], "profile");
  const poison = { name: own.name, spec: own.spec, doses: 1 };
  await Substances.land(actor, { poison, failed: false });
  await sleep(100);
  t.equal(at(), [8, 10], "Draining on a resisted dose");
  await Substances.land(actor, { poison, failed: true });
  await Substances.land(actor, { poison, failed: true });
  await sleep(200);
  t.ok(actor.items.some((item) => item.type === "criticalinjury" && item.name === "Hamstrung"), "no Critical Injury");
  t.equal(actor.effects.filter((effect) => effect.flags.starwarsffg?.weakening).length, 3, "Weakening instances");
  // an antidote takes off what the poison left
  await Substances._purge(actor, "Neurotoxin");
  await sleep(100);
  t.ok(!Substances.poisoned(actor), "still poisoned");
  // lowered characteristics, one instance at a time
  const numb = { name: "Numb", spec: { difficulty: [4, 4], reduce: 1, oneOf: "anesthetic" }, doses: 1, reduce: ["Agility", "Brawn"] };
  await Substances.land(actor, { poison: numb, failed: true, threat: 3 });
  await Substances.land(actor, { poison: { ...numb, name: "Another" }, failed: true });
  await sleep(100);
  t.equal([actor.system.characteristics.Brawn.value, actor.system.characteristics.Agility.value], [2, 2], "characteristics");
  // a sedative heals less every time until the next rest
  await actor.update({ "system.stats.strain.value": 10 });
  const sedative = { name: "Sedative", kind: "drug", spec: { instant: true, daily: { key: "sedative", amount: 3 } } };
  for (let i = 0; i < 3; i++) await Substances.administer(actor, sedative);
  await sleep(100);
  t.equal(at()[1], 4, "strain after three sedatives");
  t.ok(!Substances._works(actor, sedative), "a fourth one works");
});

test("substances: a second poison takes the first one's place whole", async (t) => {
  const { default: Substances } = await load("helpers/substances.js");
  const actor = await t.actor("character", { system: { characteristics: { Brawn: { value: 3 } }, stats: { wounds: { value: 0, max: 30 }, strain: { value: 0, max: 30 } } } });
  // the same name made twice, the second one without the first one's improvements: an antidote goes by the second
  const strong = { name: "Brew", spec: { difficulty: [3, 3], strain: 1, extras: { resist: { difficulty: 2, upgrades: 1 } } }, doses: 1 };
  const plain = { name: "Brew", spec: { difficulty: [2, 2], strain: 1 }, doses: 1 };
  await Substances.land(actor, { poison: strong, failed: true });
  await Substances.land(actor, { poison: plain, failed: true });
  await sleep(100);
  const kept = actor.effects.map((effect) => effect.flags.starwarsffg?.substancePoison).filter(Boolean);
  t.equal(kept.map((entry) => JSON.parse(entry)), [plain], "the poison kept for an antidote");
  // and on a weapon
  const blade = await t.owned(actor, "weapon", { name: "Blade", flags: { starwarsffg: { coated: { name: "Old", spec: { difficulty: [2, 3], wounds: 5 }, doses: 1 } } } });
  const vial = await t.owned(actor, "gear", { name: "New Vial", flags: { starwarsffg: { substance: { kind: "poison", spec: { difficulty: [4, 4], strain: 2 } } } } });
  const used = Substances.use(actor, vial);
  const dialog = await until(() => windows().find((app) => app.constructor.name.includes("Dialog")), "the poison's window");
  rootOf(dialog).querySelector('select[name="weapon"]').value = blade.id;
  rootOf(dialog).querySelector("footer button").click();
  await used;
  t.equal([blade.flags.starwarsffg.coated.name, blade.flags.starwarsffg.coated.spec], ["New Vial", { difficulty: [4, 4], strain: 2 }], "the new coat");
});

test("substances: acid works on droids, stimulant and other poisons do not", async (t) => {
  const { default: Substances } = await load("helpers/substances.js");
  const stats = { wounds: { value: 0, max: 30 }, strain: { value: 0, max: 30 } };
  const droid = await t.actor("character", { system: { stats } });
  await t.owned(droid, "ability", { name: "Inorganic" });
  const person = await t.actor("character", { system: { stats } });
  const named = await t.actor("rival", { name: "Battle Droid 2 (Hurt)", system: { stats } });
  const engineer = await t.actor("rival", { name: "Droid Engineer", system: { stats } });
  // the Crafting Wizard marks the droids it builds, and gives them no ability that says so
  const built = await t.actor("minion", { name: "Combat Chassis", flags: { "swffg-crafting": { droid: { chassis: "Combat Chassis" } } } });
  const specs = {};
  for (const name of ["Acid", "Stimulant", "Neurotoxin"]) specs[name] = Substances.profile(await t.owned(person, "gear", { name })).spec;
  const spared = (actor) => Object.keys(specs).filter((name) => Substances.unaffected(actor, specs[name]));
  t.equal([droid, person, named, engineer, built].map(spared), [["Stimulant", "Neurotoxin"], [], ["Stimulant", "Neurotoxin"], [], ["Stimulant", "Neurotoxin"]], "what does nothing to a droid, a person, a droid by name, a droid engineer and a crafted droid");
  const [{ default: Medicine }, { default: TalentAutomation }] = [await load("helpers/medicine.js"), await load("helpers/talent-automation.js")];
  t.equal([built, person].map((actor) => [Medicine.isDroid(actor), TalentAutomation.isDroid(actor)]), [[true, true], [false, false]], "who is a droid");
  // burning: two wounds at the start of a turn
  await Substances.land(droid, { poison: { name: "Acid", spec: specs.Acid, doses: 1 }, failed: true });
  await Substances.tick(droid);
  await until(() => droid.system.stats.wounds.value === 2, "the acid's wounds");
  // an antidote: refused by a droid with nothing to cure, and taking the acid off one that burns
  const cure = await t.owned(person, "gear", { name: "Antidote", flags: { starwarsffg: { substance: { kind: "drug", spec: { antidote: true } } } } });
  const antidote = Substances.profile(cure);
  t.equal([engineer, named, droid].map((actor) => Substances.unaffected(actor, antidote.spec)), [false, true, false], "whom an antidote does nothing to");
  await Substances.administer(droid, antidote);
  const again = await until(() => foundry.applications.instances.get("roll-builder"), "the check against the acid");
  t.equal(again.dicePool.difficulty, 1, "its difficulty, two lower");
  await again.close();
  await Substances._onRolled(droid, { name: "Acid", spec: specs.Acid, doses: 1, antidote: "Antidote" }, { message: { id: "none" }, ffg: { success: 1 } });
  await until(() => !Substances.poisoned(droid), "the acid to go");
  t.ok(Substances.unaffected(droid, antidote.spec), "an antidote still works on a droid with nothing to cure");
  // on a weapon: a hit that did damage offers acid against a droid, and the droid's check opens; a poison is not offered
  const blade = await t.owned(person, "weapon", { name: "Blade" });
  const hit = { rolls: [{ data: { flags: { starwarsffg: { uuid: blade.uuid } } } }] };
  const coat = (name) => blade.update({ "flags.starwarsffg.coated": { name, spec: specs[name], doses: 1, by: person.uuid } });
  await coat("Neurotoxin");
  t.equal(Substances.hitRows(hit, droid, 3).length, 0, "Neurotoxin offered against a droid");
  await blade.unsetFlag("starwarsffg", "coated");
  await coat("Acid");
  const [row] = Substances.hitRows(hit, droid, 3);
  t.ok(row, "acid on a weapon is not offered against a droid");
  await Substances.react(row, person);
  const roller = await until(() => foundry.applications.instances.get("roll-builder"), "the droid's check");
  t.equal(roller.dicePool.difficulty, 3, "the difficulty of the droid's check");
  await roller.close();
});

test("medical items: a stimpack does nothing for a droid, a repair patch does", async (t) => {
  const { default: MedicalItems } = await load("helpers/medical-items.js");
  const make = async (data = {}) => {
    const actor = await t.actor("character", { system: { stats: { wounds: { value: 9, max: 20 } } }, flags: { starwarsffg: { config: { enableRepairPatches: true } } }, ...data });
    const items = {};
    for (const [kind, type] of [["stim", "1"], ["patch", "2"]]) items[kind] = await t.owned(actor, "gear", { name: `Test ${kind}`, system: { quantity: { value: 3 } }, flags: { starwarsffg: { config: { medicalType: type } } } });
    return { actor, items };
  };
  const person = await make();
  const droid = await make();
  await t.owned(droid.actor, "ability", { name: "Inorganic" });
  const state = ({ actor, items }) => [actor.system.stats.wounds.value, items.stim.system.quantity.value, items.patch.system.quantity.value];
  for (const one of [person, droid]) await MedicalItems.useItem(one.actor, one.items.stim);
  t.equal([person, droid].map(state), [[4, 2, 3], [9, 3, 3]], "after a stimpack");
  t.equal(await MedicalItems.apply(droid.actor, "stim"), false, "the healing box on a droid");
  t.equal(MedicalItems.heals(droid.actor, "stim"), 0, "what the action HUD shows");
  await MedicalItems.useItem(droid.actor, droid.items.patch);
  t.equal(state(droid), [6, 3, 2], "after a repair patch");
  await droid.actor.update({ "flags.starwarsffg.config.medicalItemName": "Oil Patches" });
  t.equal(await MedicalItems.apply(droid.actor, "stim"), true, "a healing box of another name");
  // by name only an NPC is a droid, and only when the name ends with it
  const named = [];
  for (const [name, type] of [["Battle Droid 2", "nemesis"], ["Droid Engineer", "rival"], ["Bob the Droid", "character"]]) named.push(MedicalItems.refuses(await t.actor(type, { name }), "stim"));
  const pilot = await t.actor("character");
  await t.owned(pilot, "ability", { name: "Antique Pilot" });
  t.equal([...named, MedicalItems.refuses(pilot, "stim")], [true, false, false, false], "who counts as a droid");
});

test("actors: a copy keeps its skill ranks beside a custom skill", async (t) => {
  const actor = await t.actor("character");
  await sleep(100);
  await actor.update({ "system.skills.Athletics.rank": 3, "system.skills.Hacking": { value: "Hacking", label: "Hacking", rank: 2, characteristic: "Intellect", type: "General", custom: true, nontheme: true } });
  const copy = t.track(await actor.clone({ name: "Copy" }, { save: true }));
  await sleep(250);
  t.equal([copy.system.skills.Athletics.rank, copy.system.skills.Hacking?.rank], [3, 2], "ranks");
  t.ok(Object.keys(copy._source.system.skills).length > 20, "the theme's skills are missing");
});

test("actors: an effect on a lower case custom skill does not break the sheet", async (t) => {
  const actor = await t.actor("character");
  await actor.update({ "system.skills.hacking": { value: "hacking", label: "hacking", rank: 1, characteristic: "Intellect", type: "General", custom: true, nontheme: true } });
  await actor.createEmbeddedDocuments("ActiveEffect", [{ name: "purchased-x", system: { changes: [{ key: "system.skills.hacking.rank", type: "add", value: "1" }] } }]);
  await sleep(50);
  t.equal(actor.system.skills.hacking.rank, 2, "rank");
  t.equal(actor.system.skills.hacking.ranksource?.length, 1, "sources");
});

test("actors: an effect on a skill the actor does not have is ignored", async (t) => {
  const actor = await t.actor("nemesis");
  await actor.createEmbeddedDocuments("ActiveEffect", [{ name: "Odd", system: { changes: [{ key: "system.skills.Nonsense.boost", type: "add", value: "1" }] } }]);
  await sleep(50);
  t.ok(actor.talentList && actor.system.stats.cybernetics, "the actor was not fully prepared");
});

test("actors: cosmetic cybernetics take no room in the cap", async (t) => {
  const actor = await t.actor("character", { system: { characteristics: { Brawn: { value: 2 } } } });
  const implant = (name, flags = {}) => t.owned(actor, "gear", { name, system: { equippable: { equipped: true }, quantity: { value: 1 } }, flags: { starwarsffg: { config: { countsAsCybernetic: true }, ...flags } } });
  for (const name of ["Balance Tail", "Cat Claws", "Chameleon Skin", "Follicle Control", "Geno-Sculpted Body", "Geno-Sculpted Physique", "Nighteyes", "Tooth Buds"]) await implant(name);
  await implant("My Fangs", { ffgimportid: "TOOTHBUDS" });
  await implant("Whiskers", { cosmeticCybernetic: true }); // crafted as Cat Claws and given a name
  await sleep(50);
  t.equal(actor.system.stats.cybernetics.value, 0, "cosmetic ones only");
  // Magical Imbalance does not take them for cybernetics
  const { default: PcAbilities } = await load("helpers/pc-abilities.js");
  const feared = await t.actor("character");
  await t.owned(feared, "ability", { name: "Magical Imbalance" });
  const messages = game.messages.size;
  t.equal([await PcAbilities.fearFailed(actor, feared.uuid, null), game.messages.size], [null, messages], "Magical Imbalance");
  await implant("Cybernetic Arm");
  await sleep(50);
  const { value, max, overCap } = actor.system.stats.cybernetics;
  t.equal([value, max, overCap], [1, 2, false], "with an arm");
  // no rule takes them for cybernetics
  const { default: IonRules } = await load("helpers/ion.js");
  t.equal(IonRules.candidates(actor).map((item) => item.name), ["Cybernetic Arm"], "what Ion can hit");
  t.equal(IonRules.calledShotTargets(actor).map((item) => item.name), ["Cybernetic Arm"], "called shots");
  // an NPC wearing nothing else counts as one with nothing marked equipped
  const rival = await t.actor("rival");
  await t.owned(rival, "gear", { name: "Tooth Buds", system: { equippable: { equipped: true } }, flags: { starwarsffg: { config: { countsAsCybernetic: true } } } });
  await t.owned(rival, "weapon", { name: "Loose Pistol" });
  t.equal(IonRules.candidates(rival).map((item) => item.name), ["Loose Pistol"], "what Ion can hit on an NPC");
  await implant("Cybernetic Leg");
  await implant("Nighteyes", { cosmeticCybernetic: false }); // a chart implant its crafter called that
  for (const name of ["Stronger Than Flesh (Supreme)", "More Machine Than Man (Improved)"]) await t.owned(actor, "talent", { name });
  await sleep(50);
  const { default: TalentReactions } = await load("helpers/talent-reactions.js");
  const flesh = TalentReactions.damageTalents(actor).filter((entry) => entry.key === "strongerThanFlesh");
  t.equal(flesh.map((entry) => entry.soak), [2], "Stronger Than Flesh's soak");
  const { default: TalentOptions } = await load("helpers/talent-options.js");
  const weapon = await t.owned(actor, "weapon", { name: "Pistol", system: { skill: { value: "Gunnery" }, damage: { value: 5 }, crit: { value: 3 } } });
  let offered = null;
  await roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, actor.id), { look: (app) => (offered = TalentOptions.optionsFor(app).filter((option) => option.key === "moreMachine")) });
  t.equal(offered.map((option) => option.max), [2], "More Machine Than Man's boosts");
});

test("actors: the sheet's own talent sorting is used", async (t) => {
  const actor = await t.actor("character");
  for (const [name, value] of [["Alpha", "Passive"], ["Beta", "Active (Out-of-Turn)"]]) await t.owned(actor, "talent", { name, system: { activation: { value } } });
  await actor.update({ "flags.starwarsffg.config.talentSorting": "1" });
  t.equal(actor.talentList.map((talent) => talent.name), ["Beta", "Alpha"], "sorted by activation");
  await actor.update({ "flags.starwarsffg.config.talentSorting": "2" });
  t.equal(actor.talentList.map((talent) => talent.name), ["Alpha", "Beta"], "sorted by name");
});

test("macros: a new macro keeps the picture it was given", async (t) => {
  const actor = await t.actor("character", { img: "icons/svg/sun.svg" });
  const macro = await t.make(Macro.implementation, { name: "Test", type: "script", img: "icons/svg/skull.svg", command: `fromUuid("${actor.uuid}")` });
  await sleep(150);
  t.equal(macro.img, "icons/svg/skull.svg", "picture");
});

test("crew: removing crew from a ship without any does nothing", async (t) => {
  const { deregister_crew } = await load("helpers/crew.js");
  const ship = await t.actor("vehicle");
  await deregister_crew(ship, "nobody", "Pilot");
});

test("group manager: follows the actors and the players", async (t) => {
  const { GroupManager } = await load("groupmanager-ffg.js");
  const app = new GroupManager();
  await app.render(true);
  await until(() => app.rendered, "the group manager");
  let renders = 0;
  const id = Hooks.on("renderGroupManager", () => (renders += 1));
  const actor = await t.actor("character");
  await actor.update({ "system.stats.wounds.value": 1 });
  await until(() => renders > 0, "a render after an actor changed");
  await sleep(200);
  renders = 0;
  await ui.players.render();
  await until(() => renders > 0, "a render after the player list changed");
  Hooks.off("renderGroupManager", id);
});

/** An encounter with a character and an adversary, each with a slot. */
async function encounter(t) {
  const [pc, foe] = [await t.actor("character", { prototypeToken: { disposition: 1 } }), await t.actor("nemesis", { prototypeToken: { disposition: -1 } })];
  const tokens = await t.tokens(pc, foe);
  const combat = await t.make(Combat.implementation, { scene: canvas.scene.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", tokens.map((token, index) => ({ tokenId: token.id, sceneId: canvas.scene.id, actorId: token.actorId, initiative: 3 - index })));
  await combat.startCombat();
  await sleep(200);
  return { combat, pc, foe, tokens };
}

test("combat: a blank initiative is refused", async (t) => {
  const { combat } = await encounter(t);
  const [slot] = combat.turns;
  const element = document.createElement("li");
  element.dataset.combatantId = slot.id;
  const method = [combat, ui.combat].map((owner) => ({ owner, name: ["updateCombatant", "_updateCombatant"].find((name) => typeof owner[name] === "function") })).find((one) => one.name);
  t.ok(method, "no method to update a combatant");
  method.owner[method.name](element);
  const dialog = await until(() => [...foundry.applications.instances.values()].find((app) => app.element?.querySelector?.("#initiative")), "the initiative dialog");
  dialog.element.querySelector("#initiative").value = "";
  dialog.element.querySelector('[data-action="submit"]').click();
  await sleep(150);
  t.equal(combat.combatants.get(slot.id).initiative, 3, "initiative");
  t.ok(t.notices.some((notice) => /initiative value/.test(notice.message)), "no warning shown");
});

/** An item with one modifier directly on it. */
const MODIFIER = { attr1: { modtype: "Stat", mod: "Soak", value: 1 } };

test("item editor: changing what an attachment fits keeps its modifiers", async (t) => {
  const { itemEditor } = await load("items/item-editor.js");
  const item = await t.item("itemattachment", { system: { type: "weapon", attributes: MODIFIER, itemmodifier: [] } });
  const app = new itemEditor({ sourceObject: item, clickedObject: item.toObject(), typeChoices: { weapon: "Weapon", armour: "Armor", all: "All" }, standalone: true });
  await app.render(true);
  await until(() => app.rendered, "the editor");
  const select = app.element.querySelector('[name="system.type"]');
  select.value = "armour";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => item.system.type === "armour", "the type to be saved");
  await sleep(150);
  t.equal(item.system.attributes.attr1, { modtype: "Stat", mod: "Soak", value: 1 }, "modifier");
});

test("item editor: a talent of a specialization can lose its modifier", async (t) => {
  const { talentEditor } = await load("items/item-editor.js");
  const item = await t.item("specialization", { system: { talents: { talent0: { name: "One", description: "", activation: "Passive", attributes: MODIFIER } } } });
  const app = new talentEditor({ sourceObject: item, clickedObject: item.system.talents.talent0, talentId: "talent0", modifierTypes: CONFIG.FFG.allowableModifierTypes, modifierChoices: CONFIG.FFG.allowableModifierChoices });
  await app.render(true);
  await until(() => app.rendered, "the editor");
  t.ok(app.element.querySelector(".attributes-list [data-attribute], .attributes-list > *"), "the modifier is not listed");
  app.element.querySelector('.add-mod[data-action="delete"]').click();
  await sleep(400);
  t.equal(item._source.system.talents.talent0.attributes, {}, "attributes");
  t.equal(item._source.system.talents.talent0.name, "One", "name");
});

test("careers: a linked specialization can be removed again", async (t) => {
  const spec = await t.item("specialization");
  const career = await t.item("career", { system: { specializations: { [spec.id]: { name: spec.name, source: spec.uuid, id: spec.id } } } });
  await career.sheet.render(true);
  const icon = await until(() => career.sheet.element?.querySelector(".item-delete[data-specialization-id], [data-specialization-id] .item-delete, .item-delete [data-specialization-id]"), "the delete icon");
  icon.click();
  await until(() => !Object.keys(career._source.system.specializations).length, "the link to be removed");
});

test("sheets: sources and tags can be added and removed", async (t) => {
  const adversary = await t.actor("character", { flags: { core: { sheetClass: "ffg.AdversarySheetFFG" } } });
  for (const doc of [adversary, await t.item("gear")]) {
    await doc.sheet.render(true);
    await until(() => doc.sheet.rendered, "the sheet");
    for (const [cls, field, path] of [["source-control", "#book", "sources"], ["tag-control", "#tag", "tags"]]) {
      doc.sheet.element.querySelector(`.${cls}[data-action="add"]`).click();
      const dialog = await until(() => [...foundry.applications.instances.values()].find((app) => app.rendered && app.element?.querySelector?.(field)), `${path} dialog`);
      dialog.element.querySelector(field).value = "Mine";
      dialog.element.querySelector('[data-action="submit"]').click();
      await until(() => doc._source.system.metadata[path].length === 1, `${path} to be saved on the ${doc.type}`);
      await until(() => doc.sheet.element.querySelector(`.${cls}[data-action="remove"]`), "the remove icon");
      doc.sheet.element.querySelector(`.${cls}[data-action="remove"]`).click();
      await until(() => doc._source.system.metadata[path].length === 0, `${path} to be removed on the ${doc.type}`);
    }
  }
});

test("sheets: a dialog clicked for twice, or closed at once, raises no error", async (t) => {
  const { GuardedDialogV2 } = await load("helpers/dialog-helpers.js");
  const item = await t.item("gear");
  await item.sheet.render(true);
  const add = await until(() => item.sheet.element?.querySelector('.tag-control[data-action="add"]'), "the add icon");
  add.click();
  add.click(); // brings the one still being drawn to the front
  const dialogs = () => [...foundry.applications.instances.values()].filter((app) => app.rendered && app.element?.querySelector?.("#tag"));
  const [dialog] = await until(() => dialogs().length && dialogs(), "the dialog");
  t.equal(dialogs().length, 1, "dialogs open");
  await dialog.close({ animate: false });
  t.ok(dialog instanceof GuardedDialogV2, "the dialog is not a guarded one");
  dialog.bringToFront(); // what a late redraw asks for
  await sleep(100);
});

test("text: dice tags show the right number of dice, roll tags their difficulty", async (t) => {
  const enrich = async (text) => {
    const root = document.createElement("div");
    root.innerHTML = await foundry.applications.ux.TextEditor.implementation.enrichHTML(text);
    return root;
  };
  for (const [index, name] of ["easy", "average", "hard", "daunting", "formidable"].entries()) {
    t.equal((await enrich(`:${name}:`)).querySelector(".difficulty")?.textContent, "d".repeat(index + 1), name);
  }
  const tag = async (text) => {
    const root = await enrich(text);
    return [root.querySelector(".rollSkillDirect").dataset.skill, root.querySelector(".rollSkillDirect").dataset.difficulty, root.querySelectorAll(".difficulty").length, root.innerText.split(" ")[0]];
  };
  t.equal(await tag("[ROLL]Athletics, 3[/ROLL]"), ["Athletics", "3", 3, "Hard"], "a space after the comma");
  t.equal(await tag("[ROLL]Cool[/ROLL]"), ["Cool", "2", 2, "Average"], "no difficulty");
  t.equal(await tag("[ROLL]Cool,0[/ROLL]"), ["Cool", "0", 0, "Simple"], "simple");
});

test("rolls: a hotbar macro for a deleted weapon only warns", async (t) => {
  const actor = await t.actor("character");
  const before = t.notices.length;
  await game.ffg.DiceHelpers.rollItem("gone000000000000", actor.id);
  await game.ffg.DiceHelpers.rollItem("gone000000000000", "gone000000000000");
  t.equal(t.notices.length - before, 2, "warnings");
});

test("importer: compendium folders are not mistaken for item folders of the same name", async (t) => {
  const { default: ImportHelpers } = await load("importer/import-helpers.js");
  const known = new Set(game.folders.keys());
  const items = await t.make(Folder.implementation, { name: "Equipment", type: "Item" });
  const [first, second] = await Promise.all([ImportHelpers.lookupOrCreateFolder("Weapons"), ImportHelpers.lookupOrCreateFolder("Gear")]);
  for (const folder of game.folders) if (!known.has(folder.id)) t.track(folder);
  t.ok(first.id !== items.id && first.type === "Compendium", "the item folder was taken");
  t.equal(second.id, first.id, "one folder for both");
});

test("importer: adversary stat blocks find skills by their closest name", async (t) => {
  const { default: SWAImporter } = await load("importer/swa-importer.js");
  t.ok(typeof SWAImporter._bestKey === "function", "no name matching");
  // the key of the world's own skill list: "Ranged: Light", or "Ranged-Light" in the GOCK one
  const own = Object.keys(CONFIG.FFG.skills).find((key) => key.toLowerCase().replace(/[^a-z]/g, "") === "rangedlight");
  t.equal(SWAImporter._resolveWeaponSkill?.("Ranged [Light]", CONFIG.FFG.skills) ?? own, own, "a weapon skill");
});

test("stacks: no more is moved than the stack holds, and names cannot carry markup", async (t) => {
  const { default: StackHelpers } = await load("helpers/stack-helpers.js");
  const [giver, taker] = [await t.actor("character"), await t.actor("character", { name: "<b>Taker</b>" })];
  const item = await t.owned(giver, "gear", { name: "<i>Rope</i>", system: { quantity: { value: 3 } } });
  const moved = await StackHelpers._executeLocal({ sourceActor: giver, itemId: item.id, quantity: 9, targetActor: taker, merge: true });
  await sleep(100);
  t.equal([moved, giver.items.size, StackHelpers.getQuantity(taker.items.contents[0])], [3, 0, 3], "moved, left, received");
  const before = game.messages.size;
  StackHelpers._postMoveChat(giver, taker, "<i>Rope</i>", 3);
  await until(() => game.messages.size > before, "the chat line");
  const content = game.messages.contents.at(-1).content;
  t.ok(!content.includes("<b>Taker") && content.includes("&lt;b&gt;Taker"), `not escaped: ${content}`);
});

test("items: a weapon with a world's own skill shows its name, not a missing string", async (t) => {
  const item = await t.item("weapon", { system: { skill: { value: "Whittling" } } });
  const props = (await item.getItemDetails?.())?.properties ?? (await item.getChatData?.({}))?.properties;
  if (props) t.ok(!props.some((line) => String(line).includes("SWFFG.")), props.join(", "));
});

test("combat: a removed slot is named in the user's language, and a claimed one is kept", async (t) => {
  for (const key of ["Remove.Claimed", "Remove.ExtraTurn", "Remove.ExtraSlot", "Remove.Combatant", "Initiative.Multiple", "NotFound"]) t.ok(game.i18n.has(`SWFFG.Notifications.Combat.${key}`), `${key} has no string`);
});

test("settings: saving a settings window without a change writes nothing", async (t) => {
  const { set } = game.settings;
  const written = [];
  game.settings.set = async (_scope, key, value) => written.push(`${key}=${JSON.stringify(value)}`);
  try {
    for (const [key, menu] of game.settings.menus) {
      if (!key.startsWith("starwarsffg.")) continue;
      const app = new menu.type();
      if (typeof app._buildSettingsContext !== "function") continue;
      await app.render({ force: true });
      await until(() => app.rendered, key);
      const data = new foundry.applications.ux.FormDataExtended(app.form).object;
      await app._updateObject(null, data);
      t.equal(written, [], `${key} wrote`);
      await app.close();
    }
  } finally {
    game.settings.set = set;
  }
});

test("chat: a quote in a Force power upgrade's description does not cut its tooltip off", async (t) => {
  const html = await foundry.applications.handlebars.renderTemplate("systems/starwarsffg/templates/chat/roll-forcepower-card.html", {
    system: { powerUpgrades: [{ name: "Range", rank: 1, description: '<p class="note">Reach "further"</p>' }] },
  });
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const tooltip = holder.querySelector(".hover-tooltip").dataset.tooltip;
  t.ok(tooltip.includes('Reach "further"') && tooltip.endsWith("</section></section>"), tooltip);
});

test("secrets: a description hides them from someone who only watches, unless they are revealed", async (t) => {
  const { default: PopoutEditor } = await load("popout-editor.js");
  const html = '<p>Open</p><section class="secret" id="secret-a"><p>Hidden</p></section><section class="secret revealed" id="secret-b"><p>Shown</p></section>';
  const seen = async (isOwner) => [await PopoutEditor.renderDiceImages(html, { isOwner }), PopoutEditor.renderDiceImagesSync(html, { isOwner })].map((text) => ["Open", "Hidden", "Shown"].filter((word) => text.includes(word)));
  t.equal(await seen(false), [["Open", "Shown"], ["Open", "Shown"]], "a watcher");
  t.equal(await seen(true), [["Open", "Hidden", "Shown"], ["Open", "Hidden", "Shown"]], "an owner");
});

for (const type of ["character", "minion", "rival", "nemesis", "vehicle", "homestead"]) {
  test(`secrets: a ${type}'s biography shows them to its owner only, and is stored as written`, async (t) => {
    const biography = '<p>Open [AD]</p><section class="secret" id="secret-a"><p>Hidden</p></section>';
    const actor = await t.actor(type, { system: { biography } });
    const stored = actor._source.system.biography;
    const shown = async () => {
      await actor.sheet.render(true);
      await until(() => actor.sheet.rendered, "the sheet");
      await sleep(100);
      const root = actor.sheet.element?.jquery ? actor.sheet.element[0] : actor.sheet.element;
      const text = [...root.querySelectorAll('[data-edit="system.biography"]')].map((box) => box.textContent).join(" ");
      return { root, open: text.includes("Open"), code: text.includes("[AD]"), hidden: text.includes("Hidden") };
    };
    const { root, ...owner } = await shown();
    t.equal(owner, { open: true, code: false, hidden: true }, "for its owner");
    const name = root.querySelector('[name="name"]');
    name.value = "Edited";
    name.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => actor.name === "Edited", "the name to be saved");
    await actor.sheet.close();
    t.equal(actor._source.system.biography, stored, "the stored biography");
    Object.defineProperty(actor, "isOwner", { value: false, configurable: true });
    try {
      const { root: _root, ...watcher } = await shown();
      t.equal(watcher, { open: true, code: false, hidden: false }, "for a watcher");
      await actor.sheet.close({ submit: false });
    } finally {
      delete actor.isOwner;
    }
  });
}

test("secrets: an item's description shows them to its owner, and is stored as written", async (t) => {
  const description = '<p>Open</p><section class="secret" id="secret-a"><p>Hidden</p></section>';
  const item = await t.item("gear", { system: { description } });
  const stored = item._source.system.description;
  await item.sheet.render(true);
  await until(() => item.sheet.rendered, "the sheet");
  await sleep(100);
  const root = item.sheet.element?.jquery ? item.sheet.element[0] : item.sheet.element;
  t.ok(root.querySelector('[data-edit="system.description"]').textContent.includes("Hidden"), "the owner does not see the secret");
  const name = root.querySelector('[name="name"]');
  name.value = "Edited";
  name.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => item.name === "Edited", "the name to be saved");
  await item.sheet.close();
  t.equal(item._source.system.description, stored, "the stored description");
});

test("importer: a stray control character does not cut the file short", async (t) => {
  const { default: ImportHelpers } = await import("../modules/importer/import-helpers.js");
  const doc = ImportHelpers.stringToXml(`<Gears><Gear><Name>A&#x1F;B${String.fromCharCode(2)}</Name></Gear><Gear><Name>C&#8217;s&#10;D</Name></Gear></Gears>`);
  t.equal([...doc.querySelectorAll("Name")].map((name) => name.textContent), ["AB", "C\u2019s\nD"], "names");
});

test("importer: a damaged file is reported", async (t) => {
  t.allow(/could not be read|One of the files/);
  const { default: ImportHelpers } = await import("../modules/importer/import-helpers.js");
  const before = t.notices.length;
  ImportHelpers.stringToXml("<Gears><Gear><Name>A</Name></Gear><Gear><Name>B</Gear></Gears>");
  t.equal(t.notices.length, before + 1, "notices");
});

test("importer: of several files with one key, the current version is imported", async (t) => {
  const { default: ImportHelpers } = await import("../modules/importer/import-helpers.js");
  const { loadImporterLibs } = await load("helpers/lazy-libs.js");
  await loadImporterLibs();
  const zip = new JSZip();
  const add = (name, key, custom = "AddedItem") => zip.file(`Data/Species/${name}.xml`, `<Species><Key>${key}</Key><Name>${name}</Name><Custom>${custom}</Custom></Species>`);
  add("Balosars", "BAL");
  add("REMOVE Balosars", "BAL");
  add("Bind (reSpecialized) 1.22", "BIND");
  add("Bind (reSpecialized) 1.3", "BIND");
  add("Bind (Respec)", "BIND");
  add("Duel 1.0", "DUEL", "CustomItem");
  add("Duel", "DUEL", "DescOnly");
  const files = await ImportHelpers.onePerKey(zip, Object.values(zip.files).filter((file) => !file.dir));
  t.equal(files.map((file) => file.name.split("/").pop()), ["Balosars.xml", "Bind (reSpecialized) 1.3.xml", "Duel 1.0.xml"], "files");
});

test("items: editing one of two qualities of the same name leaves the other alone", async (t) => {
  const { itemEditor } = await load("items/item-editor.js");
  const quality = (id, value) => ({ _id: id, name: "Twin", type: "itemmodifier", system: { description: "", rank: 1, attributes: { [`attr${value}`]: { mod: "damage", modtype: "Weapon Stat", value } } } });
  const hero = await t.actor("character", {});
  const weapon = await t.owned(hero, "weapon", { name: "Twin Test", system: { itemmodifier: [quality("aaaaaaaaaaaaaaaa", 1), quality("bbbbbbbbbbbbbbbb", 2)] } });
  const values = () => weapon.system.itemmodifier.map((entry) => Object.values(entry.system.attributes).map((row) => Number(row.value)));
  const before = values();
  t.equal(before, [[1], [2]], "values before");
  const app = new itemEditor({ sourceObject: weapon, clickedObject: weapon.system.itemmodifier[1], typeChoices: { all: "All" } });
  await app.render(true);
  await until(() => app.rendered, "the editor");
  const input = (app.element?.jquery ? app.element[0] : app.element).querySelector('[name$=".value"]');
  t.ok(input, "no value field");
  input.value = 5;
  await app._updateObject(undefined, app._getSubmitData());
  await app.close();
  t.equal(values(), [[1], [5]], "values after");
});

const FC1_ROUND = (name, config, system) => ({ name, system: { skill: { value: "Gunnery" }, range: { value: "Medium" }, ...system }, flags: { starwarsffg: { config }, "ffg-star-wars-enhancements": { "ammo-data": { canBeUsedAsAmmo: true, type: "flechette" } } } });

test("ammo: an Anti-Vehicle round makes the attack Anti-Vehicle, another leaves the launcher as it is", async (t) => {
  const { default: SpecialAmmo } = await load("integrations/special-ammo.js");
  const { scaleProfile } = await load("helpers/apply-damage.js");
  const launcher = (name) => ({ name, type: "weapon", system: { damage: { value: 0 }, crit: { value: 0 } }, flags: {} });
  const record = { damage: 10, crit: 2, qualities: [], note: "Round", profile: { damage: 10, crit: 2 } };
  const fire = (name, extra) => scaleProfile(SpecialAmmo.applyToItemData(launcher(name), { ...record, ...extra }), true).antiVehicle;
  t.equal(fire("FC1", { antiVehicle: true }), true, "with the round");
  t.equal(fire("FC1", {}), false, "without it");
  t.equal(fire("Missile Tube", {}), true, "a Missile Tube");
});

test("combat: setback against small targets only", async (t) => {
  const { default: ItemRules } = await load("helpers/item-rules.js");
  const { hero, weapon, other } = await duel(t);
  const setback = () => ItemRules.extras(hero, "Ranged: Light", weapon).setback;
  const before = setback();
  await weapon.update({ "flags.starwarsffg.config.smallTargetSetback": "3" });
  t.equal(setback() - before, 3, "against silhouette 1");
  // V14 animates the size, and the animation stalls on a slow page
  await other.update({ width: 2, height: 2 }, { animate: false });
  await until(() => other.width === 2, "the token to grow");
  t.equal(setback() - before, 0, "against silhouette 2");
});

test("ammo: a flechette launcher's rounds, and the hint to switch them", async (t) => {
  const { default: SpecialAmmo } = await load("integrations/special-ammo.js");
  if (!SpecialAmmo.enabled) return; // needs FFG Star Wars Enhancements' Special Ammo
  const { hero, weapon } = await duel(t);
  const infantry = await t.owned(hero, "weapon", FC1_ROUND("Shot Round", {}, { damage: { value: 8 }, crit: { value: 3 } }));
  const vehicle = await t.owned(hero, "weapon", FC1_ROUND("Armor Round", { antiVehicle: true, smallTargetSetback: "3" }, { damage: { value: 10 }, crit: { value: 2 } }));
  await weapon.update({ "flags.ffg-star-wars-enhancements.special-ammo": { hasSpecialAmmo: true, types: ["flechette"] } });
  t.ok(SpecialAmmo.needsAmmo(weapon), "the launcher fires without ammo");
  await SpecialAmmo.load(weapon, vehicle.id);
  t.equal(SpecialAmmo.forRoll(weapon).antiVehicle, true, "the record");
  const { default: ItemRules } = await load("helpers/item-rules.js");
  t.equal(ItemRules.extras(hero, "Gunnery", weapon).setback, 3, "the round's setback");
  t.equal(SpecialAmmo.mismatch(weapon)?.better?.id, infantry.id, "the better round against a person");
  // the hint's button in the roll dialog loads the other round, and the setback goes with the old one
  const root = await openSheet(hero);
  root.querySelector(`.item[data-item-id="${weapon.id}"] .roll-button .skill-label, .item[data-item-id="${weapon.id}"] .roll-button`).click();
  const app = await until(() => foundry.applications.instances.get("roll-builder"), "the roll window");
  const swap = await until(() => rootOf(app)?.querySelector("[data-ammo-swap]"), "the switch button");
  t.ok(rootOf(app).querySelector(".ffg-item-rules")?.textContent.includes("Armor Round"), "the notice does not name the round");
  swap.click();
  await until(() => SpecialAmmo.loaded(weapon)?.id === infantry.id, "the other round to be loaded");
  await until(() => !rootOf(app).querySelector("[data-ammo-swap], .ffg-item-rules"), "the hint and the notice to go");
  t.equal(SpecialAmmo.mismatch(weapon), null, "the right round");
  t.equal(ItemRules.extras(hero, "Gunnery", weapon).setback, 0, "no setback with the other round");
});

const ENHANCEMENTS = "ffg-star-wars-enhancements";
const STAT = (mod, value, modtype = "Weapon Stat") => ({ [`attr${foundry.utils.randomID()}`]: { mod, modtype, value } });
const QUALITY = (name, rank, attributes = {}) => ({ _id: foundry.utils.randomID(), name, type: "itemmodifier", img: "icons/svg/item-bag.svg", system: { rank, description: "", attributes } });
const AMMO = (name, system) => ({ name, system, flags: { [ENHANCEMENTS]: { "ammo-data": { canBeUsedAsAmmo: true } } } });
/** The text of a weapon's three stat cells on an open sheet. */
const cells = (root, weapon) => [...root.querySelectorAll(`li.item[data-item-id="${weapon.id}"] > .adjusted-value`)].map((cell) => [...cell.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent.trim()).join("").trim());

/** A launcher (8 damage, crit 3, Medium; Superior +1 damage and crit -1, Blast 6, Cumbersome 1) with a skill damage of 1. */
async function launcherFor(t) {
  const { default: SpecialAmmo } = await load("integrations/special-ammo.js");
  if (!SpecialAmmo.enabled) return null; // needs FFG Star Wars Enhancements' Special Ammo
  const place = await duel(t);
  const { hero, weapon } = place;
  await weapon.update({
    system: {
      skill: { value: "Gunnery" }, damage: { value: 8 }, crit: { value: 3 }, range: { value: "Medium" }, characteristic: { value: "" }, attributes: {},
      itemmodifier: [QUALITY("Superior", 1, { ...STAT("damage", 1), ...STAT("critical", -1) }), QUALITY("Blast", 6), QUALITY("Cumbersome", 1)],
    },
    [`flags.${ENHANCEMENTS}.special-ammo`]: { hasSpecialAmmo: true },
  });
  await hero.createEmbeddedDocuments("ActiveEffect", [{ name: "Test Skill Damage", system: { changes: [{ key: "system.skills.Gunnery.damage", type: "add", value: "1" }] } }]);
  await until(() => weapon.system.damage.adjusted === 10, "the launcher's own 8 + 1 + 1");
  return { SpecialAmmo, ...place };
}

test("ammo: a round's figures count once, with what the launcher and its wielder add", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { shownStat } = await load("helpers/shown-stat.js");
  const shown = () => {
    const { system } = SpecialAmmo.fired(weapon);
    return [shownStat(system.damage), shownStat(system.crit), system.range.adjusted];
  };
  const fire = async (type, name, system) => {
    const ammo = await t.owned(hero, type, AMMO(name, system));
    await SpecialAmmo.load(weapon, ammo.id);
    return ammo;
  };
  t.equal(shown(), [10, 2, "Medium"], "standard rounds");
  // the round is rolled with Gunnery as well: the wielder's +1 is on it and on the launcher
  const missile = await fire("weapon", "Missile", { skill: { value: "Gunnery" }, characteristic: { value: "" }, attributes: {}, damage: { value: 20 }, crit: { value: 2 }, range: { value: "Extreme" }, itemmodifier: [QUALITY("Blast", 4), QUALITY("Prepare", 1)] });
  t.equal(missile.system.damage.adjusted, 21, "the missile in hand");
  t.equal(shown(), [22, 1, "Medium"], "20 + Superior 1 + skill 1");
  // a quality both have counts once, in its numbers as well
  await missile.update({ "system.itemmodifier": [QUALITY("Superior", 1, STAT("damage", 1)), QUALITY("Blast", 4)] });
  t.equal(shown(), [22, 2, "Medium"], "one Superior, the round's");
  // a box of rounds adds to the weapon: damage, Critical, range, and damage for the skill
  await fire("gear", "Hot Loads", { attributes: { ...STAT("damage", 2), ...STAT("critical", 1), ...STAT("range", 1), ...STAT("Gunnery", 1, "Skill Damage"), ...STAT("Melee", 5, "Skill Damage") } });
  t.equal(shown(), [13, 3, "Long"], "10 + 2 + 1, crit 2 + 1, one band further");
  // the boosts of one attack go on top of the round's rating, not under it
  const { default: AttackBoosts } = await load("helpers/attack-boosts.js");
  await missile.update({ "system.crit.value": 4 });
  await SpecialAmmo.load(weapon, missile.id);
  t.equal(shownStat(AttackBoosts.applyToItemData(SpecialAmmo.fired(weapon), { crit: -1 }).system.crit), 3, "4 - 1");
});

test("ammo: the round's qualities and skill dice reach the check", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { default: DiceHelpers } = await load("helpers/dice-helpers.js");
  const { default: WeaponQualities } = await load("helpers/weapon-qualities.js");
  const { default: WeaponTiming } = await load("helpers/weapon-timing.js");
  const pool = async () => {
    const { dicePool } = await DiceHelpers.assemblePool({ actorData: hero.system, baseSkillKey: "Gunnery", item: weapon });
    return { boost: dicePool.boost, difficulty: dicePool.difficulty };
  };
  const before = await pool();
  const round = await t.owned(hero, "weapon", AMMO("Guided Round", {
    skill: { value: "Gunnery" }, characteristic: { value: "" }, damage: { value: 12 }, crit: { value: 3 }, equippable: { equipped: false, carried: true },
    attributes: {}, itemmodifier: [QUALITY("Guided", 2, STAT("Gunnery", 1, "Skill Boost")), QUALITY("Cumbersome", 5), QUALITY("Prepare", 2), QUALITY("Auto-fire", null)],
  }));
  t.equal(await pool(), before, "a round that is only carried");
  await SpecialAmmo.load(weapon, round.id);
  t.equal(await pool(), { boost: before.boost + 2, difficulty: before.difficulty + 2 }, "a boost per rank, and Cumbersome 5 for Brawn 3");
  const fired = WeaponQualities.fired(weapon);
  t.equal([Boolean(fired.autofire), fired.prepare?.rank, fired.cumbersome?.rank, fired.blast?.rank], [true, 2, 5, 6], "the qualities");
  if (WeaponQualities.enabled) t.equal(WeaponTiming.preparation(weapon)?.rank, 2, "Prepare");
  t.ok(!WeaponQualities.qualities(weapon).autofire, "the launcher itself was changed");
});

test("ammo: the sheet shows a weapon as it is loaded, and before ammo with its eye button", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const round = await t.owned(hero, "weapon", AMMO("Shot Round", { skill: { value: "Gunnery" }, characteristic: { value: "" }, attributes: {}, damage: { value: 12 }, crit: { value: 4 }, itemmodifier: [QUALITY("Pierce", 3)] }));
  const root = await openSheet(hero);
  const bare = ["8 (10)", "Medium", "3 (2)"];
  t.equal(cells(root, weapon), bare, "standard rounds");
  const row = () => root.querySelector(`li.item[data-item-id="${weapon.id}"]`);
  t.ok(!row().querySelector(".ffg-ammo-stats"), "a button with nothing to compare");
  await SpecialAmmo.load(weapon, round.id);
  await until(() => row().querySelector(".ffg-ammo-stats"), "the eye button");
  t.equal(cells(root, weapon), ["12 (14)", "Medium", "4 (3)"], "with the round");
  const details = async () => {
    row().querySelector(".item-name .hover, .item-name").click();
    const box = await until(() => row().querySelector(".item-details .item-properties"), "the details");
    return [/Pierce\s*3/.test(box.textContent), /Shot Round/.test(box.textContent)];
  };
  t.equal(await details(), [true, true], "the round's quality and name in the details");
  row().querySelector(".ffg-ammo-stats").click();
  await until(() => row().querySelector(".ffg-ammo-stats-before"), "the stats before ammo");
  t.equal(cells(root, weapon), bare, "before ammo");
  t.equal(await details(), [false, false], "the details before ammo");
  row().querySelector(".ffg-ammo-stats").click();
  await until(() => !row().querySelector(".ffg-ammo-stats-before"), "the stats with ammo");
  t.equal(cells(root, weapon), ["12 (14)", "Medium", "4 (3)"], "with the round again");
});

test("ammo: the attack's card says what the sheet said, and the dialog follows other ammo", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { shownStat } = await load("helpers/shown-stat.js");
  const plain = { skill: { value: "Gunnery" }, characteristic: { value: "" }, attributes: {} };
  const burst = await t.owned(hero, "weapon", AMMO("Burst Round", { ...plain, damage: { value: 6 }, crit: { value: 5 }, itemmodifier: [QUALITY("Auto-fire", null)] }));
  const heavy = await t.owned(hero, "weapon", AMMO("Heavy Round", { ...plain, damage: { value: 15 }, crit: { value: 3 }, itemmodifier: [QUALITY("Breach", 1)] }));
  await SpecialAmmo.load(weapon, burst.id);
  const root = await openSheet(hero);
  root.querySelector(`.item[data-item-id="${weapon.id}"] .roll-button .skill-label, .item[data-item-id="${weapon.id}"] .roll-button`).click();
  const app = await until(() => foundry.applications.instances.get("roll-builder"), "the roll window");
  const box = await until(() => rootOf(app)?.querySelector(".ffg-quality-autofire input"), "Auto-fire");
  const difficulty = app.dicePool.difficulty;
  box.click();
  t.equal(app.dicePool.difficulty, difficulty + 1, "declared");
  const select = rootOf(app).querySelector("select[data-ammo-weapon]");
  select.value = heavy.id;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => !rootOf(app).querySelector(".ffg-weapon-qualities .ffg-quality-autofire"), "Auto-fire to go with its round");
  await until(() => app.dicePool.difficulty === difficulty, "its difficulty die to go");
  const before = new Set(game.messages.keys());
  rootOf(app).querySelector(".roll-button .btn").click();
  const message = await until(() => game.messages.find((one) => !before.has(one.id) && one.rolls?.[0]?.hasFFG), "the card", 8000);
  await sleep(400);
  const { system } = message.rolls[0].data;
  t.equal([shownStat(system.damage), shownStat(system.crit)], [17, 2], "the card");
  t.equal(cells(rootOf(hero.sheet), weapon), ["15 (17)", "Medium", "3 (2)"], "the sheet");
  t.ok(system.doNotSubmit.qualities.some((quality) => quality.name === "Breach"), "the round's quality on the card");
  t.track(message);
});

test("ammo: a Slow-Firing round makes its weapon wait, its last one too", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon, own, other } = setup;
  const { default: WeaponTiming } = await load("helpers/weapon-timing.js");
  if (!WeaponTiming.enabled) return;
  const round = await t.owned(hero, "weapon", AMMO("Slow Round", { skill: { value: "Gunnery" }, characteristic: { value: "" }, attributes: {}, damage: { value: 12 }, crit: { value: 3 }, itemmodifier: [QUALITY("Slow-Firing", 2), QUALITY("Limited Ammo", 1)] }));
  await SpecialAmmo.load(weapon, round.id);
  const combat = await t.make(Combat.implementation, { scene: canvas.scene.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [own, other].map((token, index) => ({ tokenId: token.id, sceneId: canvas.scene.id, actorId: token.actorId, initiative: 3 - index })));
  await combat.startCombat();
  await sleep(200);
  t.equal(WeaponTiming.waiting(weapon), 0, "before the shot");
  const root = await openSheet(hero);
  await roll(t, () => root.querySelector(`.item[data-item-id="${weapon.id}"] .roll-button`).click());
  await sleep(300);
  t.ok(!SpecialAmmo.loaded(weapon), "the round is still there");
  t.equal(WeaponTiming.waiting(weapon), 3, "after the shot");
  await combat.delete();
});

test("ammo: an equipped missile's skill dice count once", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { default: DiceHelpers } = await load("helpers/dice-helpers.js");
  const boosts = async () => (await DiceHelpers.assemblePool({ actorData: hero.system, baseSkillKey: "Gunnery", item: weapon })).dicePool.boost;
  const before = await boosts();
  const round = await t.owned(hero, "weapon", AMMO("Aimed Round", { skill: { value: "Gunnery" }, characteristic: { value: "" }, damage: { value: 12 }, crit: { value: 3 }, equippable: { equipped: false, carried: true }, attributes: STAT("Gunnery", 1, "Skill Boost"), itemmodifier: [] }));
  await SpecialAmmo.load(weapon, round.id);
  t.equal(await boosts(), before + 1, "carried");
  await round.update({ "system.equippable.equipped": true });
  await sleep(100);
  t.equal(await boosts(), before + 1, "equipped");
});

test("ammo: a second weapon, a ship's gun and a reroll have the round's figures", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { shownStat } = await load("helpers/shown-stat.js");
  const { buildReroll } = await load("dice/reroll.js");
  const { default: TwoWeapon } = await load("helpers/two-weapon.js");
  const figures = (data) => [shownStat(data.system.damage), shownStat(data.system.crit), data.system.doNotSubmit.qualities.some((quality) => quality.name === "Pierce")];
  const plain = { skill: { value: "Gunnery" }, characteristic: { value: "" }, attributes: {}, crit: { value: 4 }, itemmodifier: [QUALITY("Pierce", 3)] };
  const round = await t.owned(hero, "weapon", AMMO("Pierce Round", { ...plain, damage: { value: 12 } }));
  await SpecialAmmo.load(weapon, round.id);
  // the launcher as the second weapon of a pistol
  const pistol = await t.owned(hero, "weapon", { name: "Pistol", system: { skill: { value: "Gunnery" }, damage: { value: 5 }, crit: { value: 3 } } });
  const root = await openSheet(hero);
  root.querySelector(`.item[data-item-id="${pistol.id}"] .roll-button`).click();
  const app = await until(() => foundry.applications.instances.get("roll-builder"), "the roll window");
  if (TwoWeapon.enabled) {
    const select = await until(() => rootOf(app)?.querySelector("select[data-two-weapon]"), "the second weapon's dropdown");
    select.value = weapon.id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => rootOf(app).querySelector(`select[data-ammo-weapon="${weapon.id}"]`), "the second weapon's ammo");
    await sleep(200);
  }
  const message = await roll(t, () => {});
  if (TwoWeapon.enabled) t.equal(figures(message.rolls[0].twoWeapon.data), [14, 3, true], "the second weapon");
  t.equal(shownStat(message.rolls[0].data.system.damage), 6, "the pistol");
  // the launcher itself, and the same attack rolled again
  const first = await roll(t, () => root.querySelector(`.item[data-item-id="${weapon.id}"] .roll-button`).click());
  t.equal(figures(first.rolls[0].data), [14, 3, true], "the launcher");
  const again = buildReroll(first.rolls[0]);
  await again.evaluate();
  const second = t.track(await again.toMessage({ speaker: first.speaker }));
  await sleep(200);
  t.equal(figures(second.rolls[0].data), [14, 3, true], "the reroll");
  // a gun on a ship, fired by its gunner
  const { ship, gun, root: shipRoot } = await gunship(t);
  await gun.update({ [`flags.${ENHANCEMENTS}.special-ammo`]: { hasSpecialAmmo: true } });
  const shell = await t.owned(ship, "weapon", AMMO("Shell", { ...plain, damage: { value: 9 } }));
  await SpecialAmmo.load(gun, shell.id);
  await until(() => shipRoot.querySelector(`li.item[data-item-id="${gun.id}"] .ffg-ammo-stats`), "the ship's eye button");
  t.equal(cells(shipRoot, gun), ["9", "Close", "4"], "the ship's sheet");
  const shot = await roll(t, () => shipRoot.querySelector(".roll-button-weapon").click());
  t.equal(figures(shot.rolls[0].data), [9, 4, true], "the gunner's card");
});

test("ammo: a weapon sent to chat reads as its row does", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const round = await t.owned(hero, "weapon", AMMO("Chat Round", { skill: { value: "Gunnery" }, characteristic: { value: "" }, attributes: {}, damage: { value: 12 }, crit: { value: 4 }, itemmodifier: [QUALITY("Pierce", 3)] }));
  await SpecialAmmo.load(weapon, round.id);
  await openSheet(hero);
  const sent = async () => {
    const before = new Set(game.messages.keys());
    await hero.sheet._itemDetailsToChat(weapon.id, weapon.name);
    const message = t.track(await until(() => game.messages.find((one) => !before.has(one.id)), "the card"));
    const box = document.createElement("div");
    box.innerHTML = message.content;
    return [[...box.querySelectorAll(".basic-stats .stat")].map((stat) => stat.textContent.trim()), /Pierce/.test(box.textContent)];
  };
  t.equal(await sent(), [["14", "3", "Medium"], true], "with the round");
  rootOf(hero.sheet).querySelector(`li.item[data-item-id="${weapon.id}"] .ffg-ammo-stats`).click();
  await sleep(200);
  t.equal(await sent(), [["10", "2", "Medium"], false], "before ammo");
});

/** The rounds a row on an open sheet shows, and its tag. */
const tagOf = (root, weapon) => root.querySelector(`li.item[data-item-id="${weapon.id}"] .ffg-ammo-tag`);
const countOf = (root, weapon) => /\d+\/\d+/.exec(tagOf(root, weapon)?.querySelector(".ffg-ammo-rounds")?.textContent ?? "")?.[0] ?? null;

test("ammo: a Limited Ammo weapon counts its shots, with special ammo or without", async (t) => {
  const { default: SpecialAmmo } = await load("integrations/special-ammo.js");
  const { hero, weapon } = await duel(t);
  const plain = await t.owned(hero, "weapon", { name: "Plain Pistol" });
  const grenade = await t.owned(hero, "weapon", { name: "Frag Grenade", system: { itemmodifier: [QUALITY("Limited Ammo", 1)] } });
  const tube = await t.owned(hero, "weapon", { name: "Missile Tube", system: { itemmodifier: [QUALITY("Limited Ammo", 1)] } });
  await weapon.update({ "system.itemmodifier": [QUALITY("Limited Ammo", 3)] });
  let root = await openSheet(hero);
  t.equal([countOf(root, weapon), countOf(root, tube), tagOf(root, plain), tagOf(root, grenade)], ["3/3", "1/1", null, null], "full weapons");
  t.ok(!tagOf(root, weapon).querySelector(".ffg-ammo-reload"), "a full weapon offers a reload");
  const fire = () => rootOf(hero.sheet).querySelector(`.item[data-item-id="${weapon.id}"] .roll-button`).click();
  const shows = (text) => until(() => countOf(rootOf(hero.sheet), weapon) === text, `${text} on the sheet (it shows ${countOf(rootOf(hero.sheet), weapon)})`);
  const step = (delta) => tagOf(rootOf(hero.sheet), weapon).querySelector(`[data-step="${delta}"]`).click();
  await roll(t, fire);
  await shows("2/3");
  // corrected by hand: two quick clicks both count, and it stays within what the weapon holds
  step(-1);
  step(-1);
  await shows("0/3");
  t.ok(SpecialAmmo.problem(weapon) && !SpecialAmmo.usable(weapon), "an empty weapon can be fired");
  // firing it asks for a reload instead of opening the roll window
  fire();
  const ask = await until(() => [...foundry.applications.instances.values()].find((app) => app instanceof foundry.applications.api.DialogV2 && app.rendered), "the reload question");
  t.ok(!foundry.applications.instances.get("roll-builder"), "the roll window opened");
  rootOf(ask).querySelector('[data-action="yes"]').click();
  await shows("3/3");
  step(1);
  await sleep(150);
  t.equal(SpecialAmmo.rounds(weapon).count, 3, "more than it holds");
  step(-1);
  await shows("2/3");
  tagOf(rootOf(hero.sheet), weapon).querySelector(".ffg-ammo-reload").click();
  await shows("3/3");
  // running dry empties it, and only a reload helps
  await SpecialAmmo.runDry(weapon);
  await shows("0/3");
  await SpecialAmmo.changeRounds(weapon, 1);
  t.equal(SpecialAmmo.rounds(weapon).count, 0, "a round taken back in a weapon that ran dry");
  await SpecialAmmo.reload(weapon);
  await shows("3/3");
  t.equal(SpecialAmmo.problem(weapon), null, "after the reload");
  root = rootOf(hero.sheet);
  t.equal([countOf(root, tube), tagOf(root, plain)], ["1/1", null], "the other weapons");
});

test("ammo: special rounds count in the weapon and in the inventory", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  await weapon.update({ "system.itemmodifier": [QUALITY("Limited Ammo", 4)] });
  const box = await t.owned(hero, "gear", { ...AMMO("Hollow Points", { quantity: { value: 1 }, attributes: { ...STAT("damage", 1), ...STAT("critical", -1) } }) });
  const other = await t.owned(hero, "gear", AMMO("Ion Shots", { quantity: { value: 2 } }));
  await SpecialAmmo.changeRounds(weapon, -3);
  await SpecialAmmo.load(weapon, box.id);
  const state = () => [SpecialAmmo.rounds(weapon).count, SpecialAmmo.carriedRounds(box, weapon)];
  t.equal(state(), [4, 4], "another kind goes in as a full load");
  const root = await openSheet(hero);
  t.equal([countOf(root, weapon), Boolean(tagOf(root, weapon).querySelector("select"))], ["4/4", true], "its tag");
  await roll(t, () => root.querySelector(`.item[data-item-id="${weapon.id}"] .roll-button`).click());
  await until(() => SpecialAmmo.carriedRounds(box, weapon) === 3, "the round off the stack");
  t.equal(state(), [3, 3], "one shot, once from each");
  // the last magazine: throwing it away would leave nothing
  t.equal([SpecialAmmo.rounds(weapon).max, SpecialAmmo.needsRefill(weapon), await SpecialAmmo.reload(weapon)], [0, false, false], "nothing to reload it with");
  t.equal(state(), [3, 3], "and nothing lost");
  // the - uses rounds up, the + takes that back and no more
  await SpecialAmmo.changeRounds(weapon, -3);
  t.equal([state(), SpecialAmmo.usable(weapon)], [[0, 0], true], "used up: other ammo can still be picked");
  await SpecialAmmo.changeRounds(weapon, 9);
  t.equal(state(), [4, 4], "taken back");
  await SpecialAmmo.load(weapon, other.id);
  t.equal([SpecialAmmo.rounds(weapon).count, SpecialAmmo.problem(weapon), SpecialAmmo.carriedRounds(box, weapon)], [4, null, 4], "the other kind, and a full magazine is kept");
  // a Mixed Load has its own list
  await SpecialAmmo.setMixed(weapon, true);
  t.equal([SpecialAmmo.hasMagazine(weapon), SpecialAmmo.rounds(weapon).count], [false, 4], "Mixed Load");
  const mix = () => [SpecialAmmo.rounds(weapon).count, SpecialAmmo.carriedRounds(other, weapon)];
  await SpecialAmmo.changeRounds(weapon, -1);
  t.equal(mix(), [3, 7], "one used up out of the mix");
  await SpecialAmmo.changeRounds(weapon, 2);
  t.equal(mix(), [4, 8], "taken back into the mix");
});

/** Answer the question that is open. */
async function answer(action) {
  const ask = await until(() => [...foundry.applications.instances.values()].find((app) => app instanceof foundry.applications.api.DialogV2 && app.rendered), "a question");
  rootOf(ask).querySelector(`[data-action="${action}"]`).click();
  await until(() => !ask.rendered, "the question to close");
}

test("ammo: an early reload loses a magazine, and tops up a revolver", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  await weapon.update({ name: "Slug Pistol", "system.itemmodifier": [QUALITY("Limited Ammo", 8)] });
  const box = await t.owned(hero, "gear", AMMO("Hollow Points", { quantity: { value: 3 } }));
  const ion = await t.owned(hero, "gear", AMMO("Ion Shots", { quantity: { value: 1 } }));
  await SpecialAmmo.load(weapon, box.id);
  const state = () => [SpecialAmmo.rounds(weapon).count, SpecialAmmo.carriedRounds(box, weapon)];
  await openSheet(hero);
  const tag = () => tagOf(rootOf(hero.sheet), weapon);
  const shows = (count, total) => until(() => countOf(rootOf(hero.sheet), weapon) === count && tag().textContent.includes(` ${total} total`), `${count} and ${total} in all (it shows ${tag()?.textContent.replace(/\s+/g, " ")})`);
  await shows("8/8", 24);
  tag().querySelector('[data-step="-1"]').click();
  await shows("7/8", 23);
  t.equal(state(), [7, 23], "one used up");
  tag().querySelector(".ffg-ammo-reload").click();
  await answer("no");
  t.equal(state(), [7, 23], "changed one's mind");
  tag().querySelector(".ffg-ammo-reload").click();
  await answer("yes");
  await shows("8/8", 16);
  t.equal([state(), box.system.quantity.value], [[8, 16], 2], "the magazine is lost");
  // other ammo is a new magazine as well
  await SpecialAmmo.changeRounds(weapon, -2);
  const pick = (value) => {
    const select = tag().querySelector("select");
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  await shows("6/8", 14);
  pick(ion.id);
  await answer("no");
  await until(() => tag().querySelector("select").value === box.id, "the dropdown to go back");
  t.equal(state(), [6, 14], "kept");
  pick(ion.id);
  await answer("yes");
  await until(() => SpecialAmmo.carriedRounds(box, weapon) === 8, "the rest of the magazine to go");
  t.equal(SpecialAmmo.rounds(weapon).count, 8, "the other magazine");
  await SpecialAmmo.load(weapon, box.id);
  // a despair: what was in it is gone
  await box.update({ "system.quantity.value": 3 });
  await SpecialAmmo.changeRounds(weapon, -1);
  await SpecialAmmo.runDry(weapon);
  await SpecialAmmo.reload(weapon);
  t.equal(state(), [8, 16], "after it ran dry");
  // one round at a time: by its name, or as the sheet option says
  t.equal(SpecialAmmo.loadsByHand(weapon, box), false, "a pistol");
  await weapon.update({ name: "Only God (Revolver)" });
  await SpecialAmmo.changeRounds(weapon, -3);
  t.equal(state(), [5, 13], "three used up");
  await SpecialAmmo.reload(weapon);
  t.equal(state(), [8, 13], "topped up");
  await weapon.update({ "flags.starwarsffg.config.loading": "1" });
  t.equal(SpecialAmmo.loadsByHand(weapon, box), false, "a revolver set to Magazine");
  await weapon.update({ name: "Pistol", "flags.starwarsffg.config.loading": "2" });
  t.equal(SpecialAmmo.loadsByHand(weapon, box), true, "a pistol set to One Round at a Time");
  const arrow = { type: "gear", system: {}, flags: { [ENHANCEMENTS]: { "ammo-data": { type: "simple" } } } };
  t.equal(SpecialAmmo.loadsByHand({ name: "Compound Bow" }, arrow), true, "a bow");
  for (const [name, single] of [["Pump-Action Shotgun", true], ["Scattergun", true], ["Bolt Action Rifle", true], ["Blaster Rifle", false], ["Shotgunner's Knife", false]]) {
    t.equal(SpecialAmmo.loadsByHand({ name }), single, name);
  }
});

/** A running fight between two tokens, on the turn of the first one, which is its actor's own as a player's token is. */
async function fight(t, own, other) {
  await own.update({ actorLink: true });
  const combat = await t.make(Combat.implementation, { scene: canvas.scene.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [own, other].map((token) => ({ tokenId: token.id, sceneId: canvas.scene.id, actorId: token.actorId })));
  const mine = combat.combatants.find((one) => one.tokenId === own.id);
  for (const one of combat.combatants) await one.update({ initiative: one === mine ? 3 : 1 });
  await combat.startCombat();
  const { currentCombatant } = await load("helpers/combat-turns.js");
  if (combat.claimSlot) await combat.claimSlot(combat.round, combat.turns[combat.turn].id, mine.id);
  await until(() => game.combat === combat && currentCombatant()?.id === mine.id, "the hero's turn");
  return combat;
}

const reloadCard = (after) => until(() => game.messages.find((one) => !after.has(one.id) && one.flags?.starwarsffg?.reload), "the reload's card");

test("ammo: a reload in combat takes a maneuver, and its Undo gives all of it back", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon, own, other } = setup;
  const { default: CharacterPilot } = await load("apps/character-pilot.js");
  if (!CharacterPilot.enabled) return;
  await weapon.update({ name: "Slug Pistol", "system.itemmodifier": [QUALITY("Limited Ammo", 8)] });
  const box = await t.owned(hero, "gear", AMMO("Slugs", { quantity: { value: 9 } }));
  await SpecialAmmo.load(weapon, box.id);
  await openSheet(hero);
  const state = () => [SpecialAmmo.rounds(weapon).count, SpecialAmmo.carriedRounds(box, weapon), CharacterPilot.turnState(hero).maneuversUsed, hero.system.stats.strain.value];
  const click = async (shiftKey = false) => {
    const button = await until(() => tagOf(rootOf(hero.sheet), weapon)?.querySelector(".ffg-ammo-reload"), "the Reload button");
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey }));
  };
  const undo = async (message) => {
    const element = await until(() => document.querySelector(`#chat [data-message-id="${message.id}"] .ffg-reload-undo, #chat-notifications [data-message-id="${message.id}"] .ffg-reload-undo`), "the Undo button");
    element.click();
  };
  const start = hero.system.stats.strain.value;
  const combat = await fight(t, own, other);

  await SpecialAmmo.changeRounds(weapon, -3);
  t.equal(state(), [5, 69, 0, start], "three fired");
  let seen = new Set(game.messages.keys());
  await click();
  await answer("yes");
  const first = await reloadCard(seen);
  t.equal(state(), [8, 64, 1, start], "the free maneuver, and five rounds lost");
  t.ok(/5 x Slugs/.test(first.content) && /takes a maneuver\./.test(first.content), `the card says ${first.content}`);

  // the second one costs strain, once the player says so
  await SpecialAmmo.changeRounds(weapon, -8);
  seen = new Set(game.messages.keys());
  await click();
  await answer("no");
  t.equal(state(), [0, 56, 1, start], "kept the strain");
  await click();
  await answer("yes");
  const second = await reloadCard(seen);
  t.equal(state(), [8, 56, 2, start + 2], "a maneuver for strain");
  // the first reload is history
  await SpecialAmmo.undoReload(first);
  t.equal([state(), first.flags.starwarsffg.reload.undone], [[8, 56, 2, start + 2], undefined], "too late for the first one");
  await undo(second);
  await until(() => second.flags.starwarsffg.reload.undone, "the card to be undone");
  t.equal(state(), [0, 56, 1, start], "undone");
  t.ok(!second.content.includes("ffg-reload-undo"), "the button is still there");

  // two clicks are one reload; Shift is free
  seen = new Set(game.messages.keys());
  await click(true);
  await reloadCard(seen);
  t.equal(state(), [8, 56, 1, start], "with Shift");
  await CharacterPilot.saveTurn(hero, { ...CharacterPilot.turnState(hero), maneuversUsed: 0 });
  // the question an empty weapon asks takes Shift as well
  await SpecialAmmo.changeRounds(weapon, -8);
  SpecialAmmo._offerReload(weapon);
  const ask = await until(() => [...foundry.applications.instances.values()].find((app) => app instanceof foundry.applications.api.DialogV2 && app.rendered), "the question");
  rootOf(ask).querySelector('[data-action="yes"]').dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));
  await until(() => SpecialAmmo.rounds(weapon).count === 8, "the reload");
  t.equal(state(), [8, 48, 0, start], "with Shift, from the question");
  await SpecialAmmo.changeRounds(weapon, -8);
  await Promise.all([SpecialAmmo._reloadByHand(weapon), SpecialAmmo._reloadByHand(weapon)]);
  t.equal(state(), [8, 40, 1, start], "two clicks");

  // outside the turn: only with a granted maneuver, which the Undo grants again
  await SpecialAmmo.changeRounds(weapon, -8);
  await combat.nextTurn();
  t.equal(await SpecialAmmo._reloadByHand(weapon), false, "not the hero's turn");
  await CharacterPilot.grantManeuver(hero);
  seen = new Set(game.messages.keys());
  t.equal([await SpecialAmmo._reloadByHand(weapon), CharacterPilot.grantedManeuvers(hero), SpecialAmmo.rounds(weapon).count], [true, 0, 8], "a granted one");
  await SpecialAmmo.undoReload(await reloadCard(seen));
  t.equal([CharacterPilot.grantedManeuvers(hero), SpecialAmmo.rounds(weapon).count], [1, 0], "granted again");
  await combat.delete();
  t.equal([await SpecialAmmo._reloadByHand(weapon), CharacterPilot.turnState(hero).maneuversUsed], [true, 0], "out of combat nothing is spent");
});

test("ammo: an undone early reload carries the lost rounds again, of a Mixed Load too", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  await weapon.update({ name: "Slug Pistol", "system.itemmodifier": [QUALITY("Limited Ammo", 8)] });
  const box = await t.owned(hero, "gear", AMMO("Slugs", { quantity: { value: 3 } }));
  await SpecialAmmo.load(weapon, box.id);
  const state = () => [SpecialAmmo.rounds(weapon).count, SpecialAmmo.carriedRounds(box, weapon)];
  const reload = async () => {
    const seen = new Set(game.messages.keys());
    const done = SpecialAmmo.reload(weapon);
    if (SpecialAmmo._lost(weapon) > 0 && !SpecialAmmo.isDry(weapon, box)) await answer("yes");
    t.equal(await done, true, "reloaded");
    return reloadCard(seen);
  };
  await SpecialAmmo.changeRounds(weapon, -3);
  let message = await reload();
  t.equal(state(), [8, 16], "five lost");
  await SpecialAmmo.undoReload(message);
  t.equal(state(), [5, 21], "and back");
  await SpecialAmmo.runDry(weapon);
  message = await reload();
  await SpecialAmmo.undoReload(message);
  t.equal([SpecialAmmo.isDry(weapon, box), SpecialAmmo.carriedRounds(box, weapon)], [true, 21], "dry again");
  message = await reload();
  await SpecialAmmo.changeRounds(weapon, -1);
  await SpecialAmmo.undoReload(message);
  t.equal([state(), t.notices.at(-1).type], [[7, 15], "warning"], "a round was used since");
  // Enable Ammo, and a Mixed Load
  await weapon.update({ "flags.starwarsffg.config.enableAmmo": true, "system.ammo": { max: 8, value: 0 } });
  message = await reload();
  t.equal(SpecialAmmo.rounds(weapon).count, 8, "Enable Ammo");
  await SpecialAmmo.undoReload(message);
  t.equal(weapon.system.ammo.value, 0, "Enable Ammo undone");
  await weapon.update({ "flags.starwarsffg.config.enableAmmo": false, "flags.starwarsffg.roundsUsed": 0 });
  await SpecialAmmo.setMixed(weapon, true);
  await SpecialAmmo.changeRounds(weapon, -2);
  const mixed = state();
  message = await reload();
  t.equal(state(), [8, mixed[1]], "the mix is full");
  await SpecialAmmo.undoReload(message);
  t.equal(state(), mixed, "the mix undone");
});

test("ammo: Energy Transfer and recharging gear charge only for a reload that happens", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { default: TalentUpgrades } = await load("helpers/talent-upgrades.js");
  const { default: GearRules } = await load("helpers/gear-rules.js");
  await weapon.update({ name: "Slug Pistol", "system.itemmodifier": [QUALITY("Limited Ammo", 8)] });
  const box = await t.owned(hero, "gear", AMMO("Slugs", { quantity: { value: 1 } }));
  await SpecialAmmo.load(weapon, box.id);
  const names = () => SpecialAmmo.reloadable([hero]).map((item) => SpecialAmmo.nameWithRounds(item));
  let spent = 0;
  const spend = async () => Boolean((spent += 1));
  const pilot = { spendManeuver: spend, spendAction: async () => void (spent += 10) };
  const strain = hero.system.stats.strain.value;
  await SpecialAmmo.changeRounds(weapon, -8);
  t.equal([names(), SpecialAmmo.canReload(weapon)], [[], false], "nothing to reload it with");
  t.equal([await SpecialAmmo.reload(weapon, { pay: spend }), spent], [false, 0], "nothing is paid");
  await box.update({ "system.quantity.value": 3 });
  await SpecialAmmo.changeRounds(weapon, 6);
  const fired = SpecialAmmo.rounds(weapon).count;
  t.equal(names(), [`Slug Pistol (${fired}/8)`], "one that is not empty");
  const said = [];
  const transfer = async (last) => {
    const run = TalentUpgrades._energyTransfer(hero, null, spend, (line) => said.push(line));
    await answer("ok");
    await answer(last);
    await run;
  };
  await transfer("no");
  t.equal([spent, hero.system.stats.strain.value, said.length], [0, strain, 0], "the magazine was kept");
  await transfer("yes");
  t.equal([spent, hero.system.stats.strain.value, said.length, SpecialAmmo.rounds(weapon).count], [1, strain + 1, 1, 8], "recharged");
  // gear, as an action
  await SpecialAmmo.changeRounds(weapon, -8);
  const pack = await t.owned(hero, "gear", { name: "Test Charger", system: { description: "As an action, recharge an item or energy weapon.", quantity: { value: 1 } } });
  const active = GearRules._active;
  GearRules._active = () => ({ recharge: { name: pack.name, item: pack, line: "As an action, recharge an item or energy weapon." } });
  try {
    await GearRules.run(hero, "gr-recharge", pilot);
  } finally {
    GearRules._active = active;
  }
  t.equal([spent, SpecialAmmo.rounds(weapon).count], [11, 8], "the action, and a full weapon");
});

test("ammo: the rounds, the magazine and the ammo carried can be adjusted by hand", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  await weapon.update({ name: "Test Revolver", "system.itemmodifier": [QUALITY("Limited Ammo", 8)] });
  const box = await t.owned(hero, "gear", AMMO("Hollow Points", { quantity: { value: 3 } }));
  await box.update({ [`flags.${ENHANCEMENTS}.ammo-data.spent`]: 2 });
  await SpecialAmmo.load(weapon, box.id);
  await openSheet(hero);
  const state = () => [SpecialAmmo.rounds(weapon).count, SpecialAmmo.magazineSize(weapon), box.system.quantity.value, SpecialAmmo.supply(box, weapon).per, SpecialAmmo.carriedRounds(box, weapon)];
  const boxTag = () => tagOf(rootOf(hero.sheet), box);
  const adjust = async (item, values, action = "save") => {
    const button = await until(() => tagOf(rootOf(hero.sheet), item)?.querySelector(".ffg-ammo-adjust"), "the counter");
    button.click();
    const dialog = await until(() => [...foundry.applications.instances.values()].find((app) => app instanceof foundry.applications.api.DialogV2 && app.rendered), "the window");
    const fields = () => Object.fromEntries([...rootOf(dialog).querySelectorAll("input")].map((input) => [input.name, input.value]));
    for (const [name, value] of Object.entries(values)) {
      const input = rootOf(dialog).querySelector(`input[name="${name}"]`);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const shown = fields();
    await answer(action);
    await sleep(150);
    return shown;
  };
  t.equal(state(), [8, 8, 3, 8, 22], "two used from one of three");
  await until(() => /22 rounds, 8 each/.test(boxTag()?.textContent), "the ammo's own row");
  t.equal(await adjust(weapon, {}), { held: "8", size: "", items: "3", per: "", total: "22" }, "the window");
  t.equal(state(), [8, 8, 3, 8, 22], "saved as it was");
  await adjust(weapon, { total: 5 }, "cancel");
  t.equal(state(), [8, 8, 3, 8, 22], "cancelled");
  // the quantity makes full boxes, the total a part-used one
  t.equal((await adjust(weapon, { items: 3 })).total, "24", "three full ones");
  t.equal(state(), [8, 8, 3, 8, 24], "topped up");
  t.equal((await adjust(box, { total: 13 })).items, "2", "the quantity follows the total");
  t.equal(state(), [8, 8, 2, 8, 13], "from the ammo's row");
  await adjust(weapon, { held: 3 });
  t.equal(state(), [3, 8, 2, 8, 13], "only the weapon");
  // a box of its own size is no longer the weapon's magazine
  t.equal((await adjust(box, { per: 20 })).total, "40", "two of 20");
  t.equal(state(), [3, 8, 2, 20, 40], "20 in each");
  await SpecialAmmo.changeRounds(weapon, -3);
  t.equal(state(), [0, 8, 2, 20, 37], "counted off the box");
  await adjust(weapon, { held: 50, size: 12 });
  t.equal(state(), [12, 12, 2, 20, 37], "a larger magazine, and no more in it than fits");
  t.equal((await adjust(weapon, { size: "", per: "", items: 1 })).held, "8", "a full weapon stays full");
  t.equal(state(), [8, 8, 1, 8, 8], "back to its Limited Ammo");
  await adjust(weapon, { total: 3 });
  t.equal(state(), [3, 8, 1, 8, 3], "no more in it than is carried");
  await SpecialAmmo.runDry(weapon);
  await adjust(weapon, { items: 2, held: 6 });
  t.equal([state(), SpecialAmmo.isDry(weapon, box)], [[6, 8, 2, 8, 16], false], "after it ran dry");
  await weapon.update({ "flags.starwarsffg.config.enableAmmo": true, "system.ammo": { max: 6, value: 2 } });
  await sleep(150);
  await adjust(weapon, { size: 10, held: 9 });
  t.equal([weapon.system.ammo.max, weapon.system.ammo.value], [10, 9], "Enable Ammo");
  // two weapons of different sizes: a box is as large as the weapon it fills, and the rounds in one do not go in the other
  const slugs = await t.owned(hero, "gear", AMMO("Slugs", { quantity: { value: 2 } }));
  await slugs.update({ [`flags.${ENHANCEMENTS}.ammo-data.spent`]: 3 });
  const other = await t.owned(hero, "weapon", foundry.utils.mergeObject(weapon.toObject(), { name: "Test Shotgun", "system.itemmodifier": [QUALITY("Limited Ammo", 6)], "flags.starwarsffg.config.enableAmmo": false }));
  await weapon.update({ "flags.starwarsffg.config.enableAmmo": false, "flags.starwarsffg.config.magazineSize": "" });
  await until(() => /6 to 8 rounds each/.test(tagOf(rootOf(hero.sheet), slugs)?.textContent), "no one size");
  t.equal(await adjust(slugs, {}), { items: "2", per: "", total: "" }, "no total without a size");
  t.equal([slugs.system.quantity.value, slugs.flags[ENHANCEMENTS]["ammo-data"].spent], [2, 3], "the rounds used are kept");
  await adjust(slugs, { per: 5, total: 7 });
  t.equal([slugs.system.quantity.value, SpecialAmmo.carriedRounds(slugs, other)], [2, 7], "a size of its own");
  await SpecialAmmo.load(weapon, slugs.id);
  await adjust(weapon, { held: 5 });
  await SpecialAmmo.load(other, slugs.id);
  await adjust(other, { held: 0 });
  await adjust(other, { held: 6 });
  t.equal([SpecialAmmo.rounds(weapon).count, SpecialAmmo.rounds(other).count], [5, 2], "shared by two weapons");
});

test("ammo: a round made as gear can be made a weapon, with figures of its own", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { default: ItemTypeSwitch } = await load("helpers/item-type-switch.js");
  const plain = await t.owned(hero, "gear", { name: "Rope" });
  t.ok(!ItemTypeSwitch.canUseAsWeapon(plain), "gear that nothing fires");
  const dart = await t.owned(hero, "gear", AMMO("Electro Dart", { quantity: { value: 3 }, encumbrance: { value: 1 }, itemmodifier: [QUALITY("Stun", 3)] }));
  await SpecialAmmo.load(weapon, dart.id);
  const { id } = dart;
  t.equal(SpecialAmmo.profile(dart, weapon), null, "gear has no figures");
  await openSheet(dart);
  const entry = () => ItemTypeSwitch.headerControls(dart.sheet).map((control) => control.action);
  t.equal(entry(), ["ffgUseAsWeapon"], "the menu");
  await ItemTypeSwitch.switchFromSheet(dart.sheet, "weapon");
  const made = hero.items.get(id);
  t.equal([made.type, made.name, made.system.quantity.value, made.system.encumbrance.value, made.system.itemmodifier[0]?.name, made.flags.starwarsffg.config.enableQuantity], ["weapon", "Electro Dart", 3, 1, "Stun", true], "what it keeps");
  t.ok(SpecialAmmo.isAmmo(made) && SpecialAmmo.selection(weapon).item === made, "it is no longer loaded");
  await made.update({ "system.damage.value": 2, "system.crit.value": 4 });
  await until(() => SpecialAmmo.profile(made, weapon)?.damage === 2, "its figures");
  t.equal(SpecialAmmo.profile(made, weapon).crit, 4, "its Critical Rating");
  // back and forth keeps them
  await ItemTypeSwitch.useAsGear(made);
  t.equal(SpecialAmmo.profile(hero.items.get(id), weapon), { damage: 2, crit: 4, derived: false }, "as gear again");
  await ItemTypeSwitch.useAsWeapon(hero.items.get(id));
  t.equal([hero.items.get(id).type, hero.items.get(id).system.damage.value], ["weapon", 2], "and a weapon again");
});

test("ammo: two weapons loaded from one stack do not share its rounds", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  await weapon.update({ name: "Left Pistol", "system.itemmodifier": [QUALITY("Limited Ammo", 4)] });
  const other = await t.owned(hero, "weapon", { name: "Right Pistol", system: { itemmodifier: [QUALITY("Limited Ammo", 4)] }, flags: { [ENHANCEMENTS]: { "special-ammo": { hasSpecialAmmo: true } } } });
  const box = await t.owned(hero, "gear", AMMO("Slugs", { quantity: { value: 3 } }));
  await SpecialAmmo.load(weapon, box.id);
  await SpecialAmmo.load(other, box.id);
  const state = () => [weapon, other].map((one) => [SpecialAmmo.rounds(one).count, SpecialAmmo._spare(one)]);
  t.equal(state(), [[4, 4], [4, 4]], "12 carried, 8 of them loaded");
  await SpecialAmmo.changeRounds(weapon, -4);
  t.equal(state(), [[0, 4], [4, 4]], "one is empty");
  await SpecialAmmo.reload(weapon);
  t.equal(state(), [[4, 0], [4, 0]], "reloaded with the last box");
  await SpecialAmmo.changeRounds(weapon, -4);
  t.equal([state(), SpecialAmmo.isSpent(weapon), Boolean(SpecialAmmo.problem(weapon)), SpecialAmmo.problem(other)], [[[0, 0], [4, 0]], false, true, null], "the rest is in the other one");
});

test("ammo: a split or traded stack leaves the box in use behind", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { default: StackHelpers } = await load("helpers/stack-helpers.js");
  const friend = await t.actor("character");
  await weapon.update({ name: "Pistol", "system.itemmodifier": [QUALITY("Limited Ammo", 8)] });
  const box = await t.owned(hero, "gear", AMMO("Slugs", { quantity: { value: 4 } }));
  await SpecialAmmo.load(weapon, box.id);
  await SpecialAmmo.changeRounds(weapon, -5);
  const rounds = (actor) => actor.items.filter((item) => item.name === "Slugs").map((item) => SpecialAmmo.carriedRounds(item, weapon)).sort((a, b) => a - b);
  t.equal(rounds(hero), [27], "4 boxes, 5 used");
  await StackHelpers.splitStack(hero, box.id, 1);
  t.equal(rounds(hero), [8, 19], "split");
  const give = (quantity) => StackHelpers._executeLocal({ sourceActor: hero, itemId: box.id, quantity, targetActor: friend, merge: true });
  await give(1);
  t.equal([rounds(hero), rounds(friend)], [[8, 11], [8]], "a full box given away");
  await give(2);
  t.equal([rounds(hero), rounds(friend)], [[8], [8, 11]], "the rest, with the box in use: a stack of its own");
});

test("ammo: a weapon's magazine size can be set, with or without Enable Ammo", async (t) => {
  const { default: SpecialAmmo } = await load("integrations/special-ammo.js");
  const { hero, weapon } = await duel(t);
  t.equal(SpecialAmmo.rounds(weapon), null, "a weapon that counts nothing");
  await weapon.update({ "flags.starwarsffg.config.magazineSize": "12" });
  t.equal(SpecialAmmo.rounds(weapon), { count: 12, capacity: 12, max: 12 }, "Magazine Size");
  await roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id));
  await until(() => SpecialAmmo.rounds(weapon).count === 11, "the shot");
  await weapon.update({ "system.itemmodifier": [QUALITY("Limited Ammo", 3)] });
  t.equal(SpecialAmmo.rounds(weapon).capacity, 12, "over its Limited Ammo");
  await weapon.update({ "flags.starwarsffg.config.enableAmmo": true, "system.ammo": { max: 6, value: 2 } });
  t.equal(SpecialAmmo.rounds(weapon), { count: 2, capacity: 6, max: 6 }, "Enable Ammo");
  await SpecialAmmo.changeRounds(weapon, -2);
  t.ok(SpecialAmmo.isSpent(weapon) && !SpecialAmmo.usable(weapon), "an empty counter fires");
  await SpecialAmmo.reload(weapon);
  t.equal(weapon.system.ammo.value, 6, "reloaded");
  if (!SpecialAmmo.enabled) return;
  // each item of special ammo is one magazine of that size
  const box = await t.owned(hero, "gear", AMMO("Tracers", { quantity: { value: 2 } }));
  await weapon.update({ [`flags.${ENHANCEMENTS}.special-ammo`]: { hasSpecialAmmo: true } });
  await SpecialAmmo.load(weapon, box.id);
  const state = () => [weapon.system.ammo.value, SpecialAmmo.carriedRounds(box, weapon)];
  t.equal(state(), [6, 12], "two magazines");
  await roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id));
  await until(() => SpecialAmmo.carriedRounds(box, weapon) === 11, "the round off the stack");
  t.equal(state(), [5, 11], "one shot");
  const done = SpecialAmmo.reload(weapon);
  await answer("yes");
  await done;
  t.equal(state(), [6, 6], "reloaded early");
  await SpecialAmmo.changeRounds(weapon, -1);
  await SpecialAmmo.runDry(weapon);
  t.equal(state(), [0, 0], "ran dry on the last one");
});

test("ammo: a ship's Limited Ammo weapon loses a round to its gunner's shot", async (t) => {
  const { default: SpecialAmmo } = await load("integrations/special-ammo.js");
  const { gun, root } = await gunship(t);
  await gun.update({ "system.itemmodifier": [QUALITY("Limited Ammo", 2)] });
  await until(() => countOf(root, gun) === "2/2", "the ship's counter");
  await roll(t, () => root.querySelector(".roll-button-weapon").click());
  await until(() => SpecialAmmo.rounds(gun).count === 1, "the round off the ship's gun");
});

/** Buy options on Spend Results. @returns {Promise<?ChatMessage>} the card that reports them, if anything was bought */
async function buy(t, message, ...ids) {
  const { default: SpendResults } = await load("helpers/spend-results.js");
  const before = new Set(game.messages.keys());
  await SpendResults.process({ messageId: message.id, picks: ids.map((optionId) => ({ optionId, symbol: "advantage" })), userId: game.user.id });
  await sleep(100);
  const card = game.messages.find((one) => !before.has(one.id) && SpendResults.reportOf(one));
  return card ? t.track(card) : null;
}

test("ammo: each Linked or Auto-fire hit takes a round, and gives it back when undone", async (t) => {
  const { default: SpecialAmmo } = await load("integrations/special-ammo.js");
  const { default: SpendResults } = await load("helpers/spend-results.js");
  const { hero, weapon } = await duel(t);
  await weapon.update({ "system.itemmodifier": [QUALITY("Limited Ammo", 4), QUALITY("Linked", 3), QUALITY("Auto-fire", null)] });
  const left = () => SpecialAmmo.rounds(weapon).count;
  const hits = (message) => SpendResults.state(message).extraHits;
  const shoot = () => roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id), { pool: { success: 14, advantage: 20 }, look: (app) => { app._autoFire = true; } });
  let message = await shoot();
  t.equal(left(), 3, "after the shot");
  const report = await buy(t, message, "quality-linked", "quality-autofire");
  t.equal([left(), hits(message)], [1, 2], "one Linked, one Auto-fire");
  t.ok(/one more round/.test(report.content), "the card does not say so");
  await SpendResults.undo({ cardId: report.id, lineId: SpendResults.reportOf(report).lines[0].id, userId: game.user.id });
  t.equal([left(), hits(message)], [2, 1], "one taken back");
  // three more are asked for, and two rounds are there
  await buy(t, message, "quality-linked", "quality-linked", "quality-autofire");
  t.equal([left(), hits(message)], [0, 3], "no hit without a round");
  t.ok(SpendResults.unavailableReason(message, SpendResults.options(message).find((option) => option.id === "quality-linked")), "Linked is still offered");
  // a weapon that counts nothing is as it was
  await weapon.update({ "system.itemmodifier": [QUALITY("Linked", 1)] });
  message = await shoot();
  await buy(t, message, "quality-linked");
  t.equal([SpecialAmmo.rounds(weapon), hits(message)], [null, 1], "without Limited Ammo");
});

test("ammo: an extra hit's round comes out of the ammo carried too", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const { default: SpendResults } = await load("helpers/spend-results.js");
  await weapon.update({ "system.itemmodifier": [QUALITY("Limited Ammo", 5), QUALITY("Linked", 5)], "flags.starwarsffg.config.loading": "2" });
  const shoot = () => roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id), { pool: { success: 14, advantage: 20 } });
  // counted by the weapon's Limited Ammo, by the round's own, as a magazine, and in a Mixed Load
  for (const [name, system, data, mixed, start] of [
    ["Box", { quantity: { value: 2 } }, {}, false, 10],
    ["Loose", { quantity: { value: 3 }, itemmodifier: [QUALITY("Limited Ammo", 1)] }, {}, false, 3],
    ["Clip", { quantity: { value: 1 } }, { ammoMax: 4, ammoCurrent: 4 }, false, 4],
    ["Mixed", { quantity: { value: 3 }, itemmodifier: [QUALITY("Limited Ammo", 1)] }, {}, true, 3],
  ]) {
    const ammo = await t.owned(hero, "gear", { name, system, flags: { [ENHANCEMENTS]: { "ammo-data": { canBeUsedAsAmmo: true, ...data } } } });
    await SpecialAmmo.load(weapon, ammo.id);
    if (mixed) await SpecialAmmo.setMixed(weapon, true);
    const full = Math.min(5, start);
    const state = () => [SpecialAmmo.rounds(weapon).count, SpecialAmmo.carriedRounds(ammo, weapon)];
    t.equal(state(), [full, start], `${name}: loaded`);
    const message = await shoot();
    await until(() => SpecialAmmo.carriedRounds(ammo, weapon) === start - 1, `${name}: the shot's round`);
    await sleep(100);
    t.equal(state(), [full - 1, start - 1], `${name}: the shot`);
    const report = await buy(t, message, "quality-linked", "quality-linked");
    t.equal(state(), [full - 3, start - 3], `${name}: two Linked hits`);
    for (const line of SpendResults.reportOf(report).lines) await SpendResults.undo({ cardId: report.id, lineId: line.id, userId: game.user.id });
    t.equal(state(), [full - 1, start - 1], `${name}: both taken back`);
    await SpecialAmmo.reload(weapon);
  }
});

test("ammo: a round with less range never brings its weapon under Short", async (t) => {
  const setup = await launcherFor(t);
  if (!setup) return;
  const { SpecialAmmo, hero, weapon } = setup;
  const slow = await t.owned(hero, "gear", AMMO("Low-Velocity Shots", { attributes: STAT("range", -1) }));
  await SpecialAmmo.load(weapon, slow.id);
  t.equal(SpecialAmmo.fired(weapon).system.range.adjusted, "Short", "Medium, one band less");
  await weapon.update({ "system.range.value": "Short" });
  t.equal(SpecialAmmo.fired(weapon).system.range.adjusted, "Short", "Short stays Short");
});

test("ammo: Overpowered's free attack fires a round, and needs one", async (t) => {
  const { default: SpecialAmmo } = await load("integrations/special-ammo.js");
  const { hero, weapon } = await duel(t);
  await weapon.update({ "system.itemmodifier": [QUALITY("Limited Ammo", 2)] });
  const attack = await roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id));
  const offer = await t.make(ChatMessage.implementation, { content: `<button type="button" data-crit-auto="free-attack" data-index="0">Free</button>`, flags: { starwarsffg: { critAutomation: { actorUuid: hero.uuid, sourceMessageId: attack.id, buttons: [{ action: "free-attack", actorUuid: null }] } } } });
  const press = async () => {
    const before = new Set(game.messages.keys());
    const html = await offer.renderHTML();
    html.querySelector("[data-crit-auto]").click();
    await sleep(700);
    const fired = game.messages.filter((one) => !before.has(one.id));
    fired.forEach((one) => t.track(one));
    return fired.length;
  };
  t.equal([await press(), SpecialAmmo.rounds(weapon).count], [1, 0], "the free attack");
  t.equal([await press(), SpecialAmmo.rounds(weapon).count], [0, 0], "with nothing left");
});

test("weapons: a Critical modifier on the weapon itself counts", async (t) => {
  const actor = await t.actor("character");
  const weapon = await t.owned(actor, "weapon", { system: { crit: { value: 4 }, attributes: STAT("critical", -1) } });
  t.equal(weapon.system.crit.adjusted, 3, "rating");
});

test("importer: text on the heading's own line is kept", async (t) => {
  const { default: ImportHelpers } = await load("importer/import-helpers.js");
  for (const [text, expected] of [
    ["[H3]Burst Transmitter[h3]These powerful\nMore", "These powerful<br>More"],
    ["[H3]Name[h3]\n\nText", "Text"],
    ["[H4]Maintainer[h4][P]\n[B]At a Glance[b]", "[B]At a Glance[b]"],
    ["[H3]Unclosed\nText", "Text"],
    ["[H3]Torpedo Launcher[h3]", ""],
    ["No heading\nText", "No heading\nText"],
  ]) t.equal(ImportHelpers.cleanDescription(text), expected, text);
});

test("importer: a skill's page is updated, not added again", async (t) => {
  const { default: ImportHelpers } = await load("importer/import-helpers.js");
  const page = (name, content) => ({ name, type: "text", text: { content, format: 1 } });
  const journal = await t.make(JournalEntry.implementation, { name: "Cool", pages: [page("Cool", "old")] });
  // what two imports before 6.0.36 left, and a page of the GM's own
  await journal.createEmbeddedDocuments("JournalEntryPage", [{ ...page("Cool", "old"), sort: 1 }]);
  await journal.createEmbeddedDocuments("JournalEntryPage", [{ ...page("House Rules", "mine"), sort: 2 }]);
  const data = { name: "Cool", pages: [page("Cool", "new")] };
  await ImportHelpers.matchJournalPages(journal, data);
  await journal.update(data);
  t.equal(journal.pages.contents.sort((a, b) => a.sort - b.sort).map((entry) => [entry.name, entry.text.content]), [["Cool", "new"], ["House Rules", "mine"]], "pages");
});

test("review updates: a species' abilities, and those its character has", async (t) => {
  const { applyCopyUpdates, describe } = await load("helpers/copy-sync.js");
  const ability = (name, description, more = {}) => ({ name, type: "ability", system: { description, ...more } });
  const species = (abilities, options, pick) => ({
    name: "Test Species",
    system: { abilities: Object.fromEntries(abilities.map((entry) => [foundry.utils.randomID(), entry])) },
    flags: { starwarsffg: { speciesChoices: [{ key: "VOICE", name: options[0], options: options.slice(1).map((name) => ({ name, ranks: [], career: [], talents: [], train: [], attributes: {} })) }], ...(pick ? { speciesPicks: { VOICE: { option: pick, skills: {}, attributes: [], talents: [] } } } : {}) } },
  });
  const fresh = await t.item("species", species([ability("Reduced Silhouette", "Smaller than most."), ability("Keen Smell", "Smells well."), ability("Vocal Cords", "Speaks."), ability("No Vocal Cords", "Does not.")], ["Voice", "Vocal Cords", "No Vocal Cords"]));
  const hero = await t.actor("character");
  const attributes = STAT("wounds", 1);
  const old = await t.owned(hero, "species", species([ability("Reduced Silouette", "Smaller then most."), ability("Keen Smell", "Smels well.", { attributes }), ability("Vocal Chords", "Speaks."), ability("No Vocal Chords", "Does not.")], ["Voise", "Vocal Chords", "No Vocal Chords"], "Vocal Chords"));
  const granted = () => hero.items.filter((item) => item.type === "ability" && item.flags.starwarsffg?.fromSpecies === old.id);
  await until(() => granted().length === 3, "the abilities the species gives");
  await granted().find((item) => item.name === "Keen Smell").update({ "system.description": "My own words." });

  const result = await applyCopyUpdates([{ uuid: old.uuid, sourceUuid: fresh.uuid, fieldIds: ["abilities", "choices"] }]);
  t.equal(result, { updated: 1, failed: [] }, "result");
  for (const field of ["abilities", "choices"]) t.equal(describe("species", old.toObject()).get(field).norm, describe("species", fresh.toObject()).get(field).norm, field);
  t.equal(Object.keys(old.system.abilities).length, 4, "abilities on the copy");
  t.ok(Object.values(old.system.abilities).find((entry) => entry.name === "Keen Smell").system.attributes, "modifiers given to the copy's ability");
  t.equal(old.flags.starwarsffg.speciesPicks.VOICE.option, "Vocal Cords", "the answer taken");
  t.equal(granted().map((item) => [item.name, item.system.description]).sort(), [["Keen Smell", "My own words."], ["Reduced Silhouette", "Smaller than most."], ["Vocal Cords", "Speaks."]], "on the character");
});

test("holsters: the name of the armour does not push a weapon's stats together", async (t) => {
  const { default: Holsters } = await load("helpers/holsters.js");
  const hero = await t.actor("character");
  const weapon = await t.owned(hero, "weapon", { system: { range: { value: "Engaged" }, equippable: { carried: true, equipped: false } } });
  const holster = { _id: foundry.utils.randomID(), name: "Integrated Holsters", type: "itemattachment", system: { description: "Holds two weapons with an encumbrance of 3 or less in holsters.", itemmodifier: [], attributes: {} } };
  const armour = await t.owned(hero, "armour", { name: "Jumpsuit of a Very Long Name ".repeat(5).trim(), system: { itemattachment: [holster], equippable: { carried: true, equipped: true } } });
  await Holsters.set(armour, { [weapon.id]: 1 });
  const root = await openSheet(hero);
  const tag = await until(() => root.querySelector(`li.item[data-item-id="${weapon.id}"] .ffg-holster-tag`), "the holster line");
  // columns have a width only on the tab that shows
  tag.closest(".tab")?.classList.add("active");
  const row = tag.closest("li.item");
  const header = row.closest(".weapon-items").querySelector(".items-header");
  for (const column of ["damage", "range", "crit"]) {
    const [cell, title] = [row, header].map((line) => line.querySelector(`.wpn-col-${column}`).getBoundingClientRect());
    t.ok(title.width > 0, `the ${column} column does not show`);
    t.ok(Math.abs(cell.width - title.width) < 12, `the ${column} cell is ${cell.width}px wide, its header ${title.width}px`);
  }
});

test("spend results: players spend an NPC's threat and despair, and nothing else of it", async (t) => {
  const { default: SpendResults } = await load("helpers/spend-results.js");
  const { hero, weapon, enemy, own, other } = await duel(t);
  const player = t.track(await User.create({ name: `Test Player ${foundry.utils.randomID(4)}`, role: CONST.USER_ROLES.PLAYER }));
  await hero.update({ [`ownership.${player.id}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
  const gun = await t.owned(enemy, "weapon", { name: "Foe Blaster", system: { skill: { value: "Ranged: Light" }, damage: { value: 6 }, crit: { value: 3 }, range: { value: "Medium" } } });
  other.object.control();
  own.object.setTarget(true, { releaseOthers: true });
  const pool = { advantage: 0, threat: 12 };
  const foe = await roll(t, () => game.ffg.DiceHelpers.rollItem(gun.id, enemy.id), { pool });
  other.object.setTarget(true, { releaseOthers: true });
  const mine = await roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id), { pool });
  t.equal(SpendResults.symbolsFor(player, foe), ["threat", "despair"], "of the NPC's roll");
  t.equal(SpendResults.symbolsFor(player, mine), ["advantage", "triumph"], "of the player's own character");
  t.equal(SpendResults.symbolsFor(game.user, foe).length, 4, "the GM's");
  t.ok(!SpendResults.canSpend(player, foe), "the NPC's roll is the player's to reroll");

  // carried out for the player, as the GM's client does it
  const spend = async (message, optionId, symbol) => {
    const before = new Set(game.messages.keys());
    await SpendResults.process({ messageId: message.id, context: "combat", picks: [{ optionId, symbol, targetUuid: own.uuid }], userId: player.id });
    await sleep(100);
    return game.messages.filter((one) => !before.has(one.id) && SpendResults.reportOf(one)).map((one) => t.track(one));
  };
  const left = SpendResults.remaining(foe).threat;
  t.equal((await spend(foe, "boostTarget", "threat")).length, 1, "the boost was not bought");
  t.equal(left - SpendResults.remaining(foe).threat, 2, "threat spent");
  t.equal((await spend(foe, "recoverStrain", "advantage")).length, 0, "the NPC's advantage was spent");
  t.equal((await spend(mine, "sufferStrain", "threat")).length, 0, "the player spent their own threat");

  // whispered to the GM, or a friend's: not for the players
  await foe.update({ whisper: [game.user.id] });
  t.equal(SpendResults.symbolsFor(player, foe), [], "of a roll they cannot see");
  await foe.update({ whisper: [] });
  await other.update({ disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY });
  t.equal(SpendResults.symbolsFor(player, foe), [], "of a friendly NPC's roll");
});

test("spend results: a defender's talent is its own player's, and an NPC's untargeted roll lands on the spender", async (t) => {
  const { default: SpendResults } = await load("helpers/spend-results.js");
  const { hero, enemy, own, other } = await duel(t);
  const [player, friend] = [t.track(await User.create({ name: `Test Player ${foundry.utils.randomID(4)}`, role: 1 })), t.track(await User.create({ name: `Test Friend ${foundry.utils.randomID(4)}`, role: 1 }))];
  await hero.update({ [`ownership.${player.id}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER });
  await t.owned(hero, "talent", { name: "Block (Improved)" });
  const club = await t.owned(enemy, "weapon", { name: "Foe Club", system: { skill: { value: "Melee" }, damage: { value: 3 }, crit: { value: 4 }, range: { value: "Engaged" } } });
  other.object.control();
  own.object.setTarget(true, { releaseOthers: true });
  const pool = { advantage: 0, threat: 12 };
  const message = await roll(t, () => game.ffg.DiceHelpers.rollItem(club.id, enemy.id), { pool });
  const block = SpendResults.options(message, "combat").find((option) => option.id === `talent-tr-block-${own.id}`);
  t.ok(block, "Block (Improved) is not offered");
  t.equal([player, friend, game.user].map((user) => SpendResults.mayPick(user, block)), [true, false, true], "who may hit back");
  const threat = SpendResults.remaining(message).threat;
  await SpendResults.process({ messageId: message.id, context: "combat", picks: [{ optionId: block.id, symbol: "threat" }], userId: friend.id });
  t.equal(SpendResults.remaining(message).threat, threat, "spent by somebody else");

  // nobody targeted, while the players have the NPC in their sights
  await message.update({ "flags.starwarsffg.attack.targets": [] });
  own.object.setTarget(false, { releaseOthers: true });
  t.equal(SpendResults.targetChoices(message, "target", player).map((choice) => choice.uuid), [own.uuid], "whom it lands on");
  t.equal(SpendResults.targetChoices(message, "target", friend), [], "for a player with nobody on the scene");

  // the players' own ship, fired by the GM
  const ship = await t.actor("vehicle", { flags: { starwarsffg: { crew: [{ actor_id: hero.id, role: "Pilot" }] } } });
  const fake = { author: game.user, whisper: [], flags: {}, speaker: { actor: ship.id } };
  t.equal(SpendResults.symbolsFor(player, fake), [], "of their own ship's roll");
});

test("shared memories: Mechanics gives its rank only, and the weapon's skill its dice", async (t) => {
  const { default: SharedMemories } = await load("helpers/shared-memories.js");
  const { default: TwoWeapon } = await load("helpers/two-weapon.js");
  const { skillKeyIn } = await load("helpers/skill-keys.js");
  t.ok(SharedMemories.enabled, "Talent Automation is off");
  const { hero, weapon } = await duel(t);
  const light = skillKeyIn(hero.system.skills, "Ranged: Light");
  await hero.update({ "system.skills.Mechanics.rank": 2 });
  await hero.createEmbeddedDocuments("ActiveEffect", [
    { name: "Gearhead and Utility Arms", system: { changes: [{ key: "system.skills.Mechanics.boost", type: "add", value: "2" }, { key: "system.skills.Mechanics.remsetback", type: "add", value: "1" }] } },
    { name: "Light Touch", system: { changes: [{ key: `system.skills.${light}.boost`, type: "add", value: "1" }] } },
  ]);
  const other = await t.owned(hero, "weapon", { name: "Test Pistol", system: { skill: { value: "Ranged: Light" }, damage: { value: 5 }, crit: { value: 3 }, range: { value: "Medium" } } });
  const remember = (item) => {
    const override = SharedMemories._override(hero, item);
    return item.update({ "flags.starwarsffg.sharedMemories": { encounter: 99999, override, previous: null }, "flags.starwarsffg.rollOverride": override });
  };
  const dice = (app) => [app.dicePool.proficiency, app.dicePool.ability, app.dicePool.boost, app.dicePool.remsetback];
  const open = async (item) => {
    game.ffg.DiceHelpers.rollItem(item.id, hero.id);
    const app = await until(() => foundry.applications.instances.get("roll-builder"), "the roll window");
    await until(() => app.rendered && rootOf(app)?.querySelector(".roll-profile-skill"), "the skill dropdown");
    await sleep(50);
    return app;
  };
  const pick = async (app, skill) => {
    const select = rootOf(app).querySelector(".roll-profile-skill");
    select.value = skill;
    $(select).trigger("change");
    await sleep(150);
  };
  const shut = async (app) => {
    await app.close({ animate: false });
    await until(() => !foundry.applications.instances.get("roll-builder"), "the roll window to close");
  };

  // picked by hand, Mechanics is Mechanics
  let app = await open(weapon);
  t.equal(dice(app), [0, 4, 1, 0], "the weapon's own skill");
  await pick(app, "Mechanics");
  t.equal([app.dicePool.boost, app.dicePool.remsetback], [2, 1], "Mechanics picked by hand");
  await shut(app);

  await remember(weapon);
  t.ok(SharedMemories.active(weapon), "the ability is not in force");
  app = await open(weapon);
  t.equal(dice(app), [2, 2, 1, 0], "with Shared Memories");
  await pick(app, "");
  await pick(app, "Mechanics");
  t.equal(dice(app), [2, 2, 1, 0], "after a rebuild");
  await shut(app);

  const message = await roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id));
  t.equal([message.flags.starwarsffg.check?.skill, message.flags.starwarsffg.sharedMemories], [light, [weapon.uuid]], "the card");

  // the weapon's own qualities are not the skill's
  await weapon.update({ "system.itemmodifier": [QUALITY("Accurate", 2, STAT("Add Boost", 1, "Roll Modifiers"))] });
  await sleep(100);
  app = await open(weapon);
  t.equal(dice(app), [2, 2, 3, 0], "an Accurate 2 weapon");
  await pick(app, "");
  await pick(app, "Mechanics");
  t.equal(dice(app), [2, 2, 3, 0], "an Accurate 2 weapon after a rebuild");
  await shut(app);

  // both weapons of a two-weapon attack
  await remember(other);
  app = await open(weapon);
  TwoWeapon._choose(app, other.id);
  await sleep(200);
  t.equal([app._countsAs, ...dice(app)], [light, 2, 2, 3, 0], "a two-weapon attack");
  await shut(app);
});

/** A healer, P.N.C.A. with Caretaker as an ability, and a patient with 9 wounds and 8 strain; `treat` makes a Medicine check. */
async function ward(t) {
  const { default: Caretaker } = await load("helpers/caretaker.js");
  t.ok(game.ffg.Medicine.enabled && Caretaker.enabled, "Medicine or Talent Automation is off");
  const medic = await t.actor("character", { name: "Medic" });
  const carer = await t.actor("character", { name: "Carer" });
  await t.owned(carer, "ability", { name: "Caretaker" });
  const patient = await t.actor("character", { name: "Patient", system: { stats: { wounds: { value: 9, max: 12 }, strain: { value: 8, max: 12 } } } });
  const none = { ability: 0, proficiency: 0, difficulty: 0, challenge: 0, boost: 0, setback: 0, force: 0, failure: 0, threat: 0, triumph: 0, despair: 0 };
  // one blue die only: the symbols are the ones put in
  const blank = async (work) => {
    const random = CONFIG.Dice.randomUniform;
    CONFIG.Dice.randomUniform = () => 0.999;
    try {
      return await work();
    } finally {
      CONFIG.Dice.randomUniform = random;
    }
  };
  const treat = (healer, success, advantage) => blank(() => roll(t, () => game.ffg.Medicine.roll(healer, { patientUuid: patient.uuid, mode: "wounds" }), { pool: { ...none, boost: 1, success, advantage } }));
  const again = async (message) => {
    const { buildReroll, rerollFlags } = await load("dice/reroll.js");
    const { default: CheckOutcome } = await load("dice/check-outcome.js");
    const fresh = buildReroll(message.rolls[0]);
    await blank(() => fresh.evaluate());
    const created = t.track(await fresh.toMessage({ speaker: message.speaker, flags: { starwarsffg: rerollFlags(message) } }));
    await CheckOutcome.replay(message, created);
    await sleep(100);
    return created;
  };
  const hurt = () => [patient.system.stats.wounds.value, patient.system.stats.strain.value];
  const marked = () => patient.effects.filter((effect) => effect.flags?.starwarsffg?.tool === "caretaker-reroll").length;
  return { Caretaker, medic, carer, patient, treat, again, hurt, marked };
}

test("caretaker: a patient somebody else healed can be treated again, for strain only", async (t) => {
  const { Caretaker, medic, carer, patient, treat, hurt, marked } = await ward(t);
  t.ok(!Caretaker.repeat(carer, patient).ok, "a repeat before any treatment");
  await treat(medic, 2, 1);
  t.equal(hurt(), [7, 7], "after the medic's check");
  t.equal([Caretaker.repeat(carer, patient).ok, Caretaker.repeat(medic, patient).ok], [true, false], "who may treat them again");
  await treat(carer, 2, 3);
  t.equal([...hurt(), marked()], [7, 4, 1], "after Caretaker's check");
  t.equal(Caretaker.repeat(carer, patient).reason, "UsedOutOfCombat", "a second repeat out of combat");
});

test("caretaker: a treatment that healed nothing does not open a repeat", async (t) => {
  const { Caretaker, medic, carer, patient, treat, hurt } = await ward(t);
  await treat(medic, 0, 0);
  t.equal(hurt(), [9, 8], "after a failure");
  t.equal(Caretaker.repeat(carer, patient), { ok: false, reason: "NotHealed" }, "the repeat");
});

test("caretaker: a check opened before somebody else treated the patient counts as the repeat", async (t) => {
  const { medic, carer, patient, treat, hurt, marked } = await ward(t);
  const { default: CheckOutcome } = await load("dice/check-outcome.js");
  await treat(medic, 2, 1);
  // what the window of an ordinary treatment carries, rolled only now
  const plan = { patientUuid: patient.uuid, mode: "wounds", critId: null, override: false, method: "medicine", caretaker: null };
  const late = await roll(t, () => game.ffg.DiceHelpers.rollSkillDirect(carer.system.skills.Medicine, carer.system.characteristics.Intellect, 0, { document: carer, actor: carer, data: carer.system }), { pool: { success: 2, advantage: 3, difficulty: 0 } });
  const { success, advantage } = late.rolls[0].ffg;
  await CheckOutcome.settle(late, "medicine", { actorUuid: carer.uuid, plan });
  await sleep(100);
  t.ok(success >= 2, "the late check failed");
  t.equal([...hurt(), marked()], [7, Math.max(0, 7 - advantage), 1], "after the late check");
});

test("caretaker: a rerolled repeat stays one, also in the next encounter", async (t) => {
  const { medic, carer, patient, treat, again, hurt, marked } = await ward(t);
  await treat(medic, 2, 1);
  const message = await treat(carer, 2, 3);
  t.equal([...hurt(), marked()], [7, 4, 1], "after the repeat");
  const second = await again(message);
  t.equal([...hurt(), marked()], [7, 4, 1], "after its reroll");
  const encounter = game.settings.get("starwarsffg", "recoveryEncounter");
  await game.settings.set("starwarsffg", "recoveryEncounter", encounter + 1);
  try {
    await again(second);
    t.equal([...hurt(), marked()], [7, 4, 1], "after a reroll in the next encounter");
    t.ok(!game.ffg.EncounterRecovery.used(patient, "medicine"), "the reroll used up the next encounter's treatment");
  } finally {
    await game.settings.set("starwarsffg", "recoveryEncounter", encounter);
  }
});

test("medicine: a treatment that was refused is refused again when rerolled", async (t) => {
  const { medic, patient, treat, again, hurt } = await ward(t);
  const { default: CheckOutcome } = await load("dice/check-outcome.js");
  await treat(medic, 2, 1);
  const plan = { patientUuid: patient.uuid, mode: "wounds", critId: null, override: false, method: "medicine", caretaker: null };
  const late = await roll(t, () => game.ffg.DiceHelpers.rollSkillDirect(medic.system.skills.Medicine, medic.system.characteristics.Intellect, 0, { document: medic, actor: medic, data: medic.system }), { pool: { success: 3, advantage: 3, difficulty: 0 } });
  await CheckOutcome.settle(late, "medicine", { actorUuid: medic.uuid, plan });
  t.equal(hurt(), [7, 7], "after the refused check");
  await again(late);
  t.equal(hurt(), [7, 7], "after its reroll");
});

test("traits: a wounded Wookiee's rage is on the weapons, once", async (t) => {
  const rule = "When a Wookiee has suffered any wounds, he deals +1 damage to Brawl and Melee attacks.  When a Wookiee is Critically Injured, he instead deals +2 damage to Brawl and Melee attacks.";
  const actor = await t.actor("character", { system: { characteristics: { Brawn: { value: 3 } }, stats: { wounds: { value: 0, max: 12 } } } });
  const weapon = (name, skill) => ({ name, type: "weapon", system: { skill: { value: skill }, damage: { value: 5 }, characteristic: { value: "" } } });
  await actor.createEmbeddedDocuments("Item", [weapon("Club", "Melee"), weapon("Fist", "Brawl"), weapon("Pistol", "Ranged-Light")]);
  await actor.createEmbeddedDocuments("Item", [{ name: "Wookiee", type: "species", system: { abilities: { rages: { name: "Rages when Wounded", type: "ability", system: { description: rule } } } } }]);
  await sleep(300);
  const damage = () => ["Club", "Fist", "Pistol"].map((name) => Number(actor.items.getName(name).system.damage.adjusted));
  const base = damage();
  const more = () => damage().map((value, index) => value - base[index]);
  t.equal(more(), [0, 0, 0], "unhurt");
  await actor.update({ "system.stats.wounds.value": 3 });
  t.equal(more(), [1, 1, 0], "wounded");
  const { default: Traits } = await load("helpers/traits.js");
  // named after the rule as well, or left without its modifiers: still once
  await actor.createEmbeddedDocuments("Item", [{ name: "Wookiee Rage", type: "ability", system: { description: rule } }, { name: "Wookie Rage (Damaged)", type: "ability" }, { name: "Marksman", type: "ability", system: { attributes: { attr1: { modtype: "Skill Damage", mod: "Ranged-Light", value: 0 } } } }]);
  await sleep(300);
  t.equal(more(), [1, 1, 0], "wounded, with leftovers");
  const [crit] = await actor.createEmbeddedDocuments("Item", [{ name: "Test Injury", type: "criticalinjury" }]);
  await sleep(100);
  t.equal(more(), [2, 2, 0], "critically injured");
  const message = await roll(t, () => game.ffg.DiceHelpers.rollItem(actor.items.getName("Club").id, actor.id), { pool: { success: 1, difficulty: 0 } });
  t.equal(Number(message.rolls[0].data.system.damage.adjusted) - base[0], 2, "on the card");
  await crit.delete();
  await actor.update({ "system.stats.wounds.value": 0 });
  await sleep(100);
  t.equal(more(), [0, 0, 0], "healed");
  // the table's own switch, with its modifiers
  await actor.createEmbeddedDocuments("Item", [{ name: "Wookie Rage (Critical)", type: "ability", system: { active: true, attributes: { attr2: { modtype: "Skill Damage", mod: "Melee", value: 2 } } } }]);
  await actor.update({ "system.stats.wounds.value": 1 });
  await sleep(300);
  t.equal(Traits.rage(actor), null, "beside a switch of the table's own");
});

test("traits: the open sheet's weapon damage follows the rage", async (t) => {
  const actor = await t.actor("character", { system: { characteristics: { Brawn: { value: 3 } }, stats: { wounds: { value: 0, max: 12 } } } });
  await actor.createEmbeddedDocuments("Item", [
    { name: "Club", type: "weapon", system: { skill: { value: "Melee" }, damage: { value: 5 }, characteristic: { value: "" } } },
    { name: "Rages when Wounded", type: "ability", system: { description: "When a Wookiee has suffered any wounds, he deals +1 damage to Brawl and Melee attacks." } },
  ]);
  await sleep(200);
  await openSheet(actor);
  const id = actor.items.getName("Club").id;
  // "5", or "5 (6)" once something changes it: the row's first cell, without its popup
  const shown = () => {
    const cell = rootOf(actor.sheet).querySelector(`.item[data-item-id="${id}"] .adjusted-value`);
    return Number([...(cell?.childNodes ?? [])].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("").match(/\d+/g)?.pop());
  };
  const base = shown();
  t.ok(base >= 5, `no damage found on the row: ${base}`);
  const drawn = () => rootOf(actor.sheet).querySelector(`.item[data-item-id="${id}"]`);
  const step = async (dir) => {
    rootOf(actor.sheet).querySelector(`.ffg2-step[data-stat="wounds"][data-dir="${dir}"]`).click();
    await sleep(400);
  };
  await step(1);
  t.equal(shown() - base, 1, "after the + button");
  const row = drawn();
  await step(1);
  t.ok(drawn() === row, "a second wound redrew the whole sheet");
  await step(-1);
  await step(-1);
  t.equal(shown() - base, 0, "healed with the - button");
  await actor.update({ "system.stats.wounds.value": 4 });
  await sleep(400);
  t.equal(shown() - base, 1, "after damage from elsewhere");
  const input = rootOf(actor.sheet).querySelector('[name="data.stats.wounds.value"]');
  input.value = "0";
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await sleep(500);
  t.equal([actor.system.stats.wounds.value, shown() - base], [0, 0], "healed by typing");
  // what another player's client sees: the update came without a redraw
  await actor.update({ "system.stats.wounds.value": 2 }, { render: false });
  actor.sheet.syncVitalInputs();
  await sleep(400);
  t.equal(shown() - base, 1, "on another client");
  await actor.sheet.close();
});

test("talents: No Time to Die costs what its own text says", async (t) => {
  const { default: TalentTactics } = await load("helpers/talent-tactics.js");
  const { default: TextTalents } = await load("helpers/text-talents.js");
  const light = Number(game.settings.get("starwarsffg", "dPoolLight"));
  const dark = Number(game.settings.get("starwarsffg", "dPoolDark"));
  const recovers = "Once per session, the character may perform the No Time to Die incidental to recover strain and/or wounds in any combination up to their ranks in Cool or Discipline.";
  const older = "Once per session, as a maneuver, spend a Destiny Point to recover strain and/or wounds in any combination up to ranks in Cool or Discipline.";
  try {
    for (const [description, free] of [[recovers, true], [older, false]]) {
      await game.settings.set("starwarsffg", "dPoolLight", 2);
      await game.settings.set("starwarsffg", "dPoolDark", 1);
      const actor = await t.actor("character", { system: { stats: { wounds: { value: 5, max: 12 }, strain: { value: 6, max: 12 } }, skills: { Cool: { rank: 3 } } } });
      await t.owned(actor, "talent", { name: "No Time to Die", system: { description } });
      const entry = TalentTactics.pilotEntries(actor).find((one) => one.key === "tc-noTimeToDie");
      t.equal(!!entry?.maneuver, !free, "a maneuver");
      let maneuvers = 0;
      const running = TalentTactics.run(actor, "tc-noTimeToDie", { spendManeuver: async () => !!++maneuvers });
      const dialog = await until(() => [...foundry.applications.instances.values()].find((app) => app.options.window.title === "No Time to Die" && app.rendered), "the window");
      dialog.element.querySelector('[name="strain"]').value = "2";
      dialog.element.querySelector('[name="wounds"]').value = "1";
      dialog.element.querySelector('button[type="submit"]').click();
      await running;
      await sleep(300);
      t.equal([actor.system.stats.strain.value, actor.system.stats.wounds.value, maneuvers, Number(game.settings.get("starwarsffg", "dPoolLight")) === 2], [4, 4, free ? 0 : 1, free], free ? "the folio's" : "the older one");
    }
  } finally {
    await game.settings.set("starwarsffg", "dPoolLight", light);
    await game.settings.set("starwarsffg", "dPoolDark", dark);
  }
  // about somebody else's check: no dice on the character's own
  const actor = await t.actor("character", {});
  await t.owned(actor, "talent", { name: "Marked for Death (Improved)", system: { description: "Before the chosen target of Marked for Death makes a check, the character may suffer 1 strain to add [FA] to that check." } });
  const offered = [];
  TextTalents.options({ actor, item: null, skill: "Perception", add: (option) => offered.push(option.label) });
  t.equal(offered, [], "offered on the character's own check");
});

test("career powers: the Seeker's, by every data set's name for them", async (t) => {
  const { default: CareerPowers } = await load("helpers/career-powers.js");
  const listed = { "Executioner (Respec)": ["Bind", "Enhance"], "Executioner (reSpecialized Beta)": ["Bind", "Enhance"], "Hermit (Respec)": ["Alter", "Commune"], "Hermit (reSpecialized Beta)": ["Alter", "Commune"], "Warleader (Respec)": ["Battle Meditation", "Foresee"], Lancer: ["Manipulate", "Commune"] };
  for (const [name, powers] of Object.entries(listed)) t.equal(CareerPowers.listFor(await t.item("specialization", { name })).powers, powers, name);
  t.equal(CareerPowers.listFor(await t.item("career", { name: "Seeker" })).powers, ["Farsight", "Seek"], "Seeker");
  const actor = await t.actor("character", {});
  await actor.createEmbeddedDocuments("Item", [{ name: "Seeker", type: "career" }]);
  await actor.createEmbeddedDocuments("Item", [{ name: "Hermit (Respec)", type: "specialization" }]);
  await sleep(300);
  const price = (name) => CareerPowers.price(actor, { name, system: { base_cost: 10 } }).cost;
  t.equal(["Farsight (Respec)", "Seek (Respec)", "Alter (Respec)", "Commune", "Bind (Respec)"].map(price), [5, 5, 5, 5, 10], "prices");
  t.equal(actor.items.filter((item) => CareerPowers.isOpen(item)).length, 2, "free picks");
});

/** The Seeker folios' talents (helpers/talent-seeker.js): a character with them, a foe and a beast, in a running fight. */
async function seeker(t, talents, { system = {}, fighting = true } = {}) {
  const { default: TalentSeeker } = await load("helpers/talent-seeker.js");
  const hero = await t.actor("character", {
    name: "Seeker",
    prototypeToken: { disposition: 1, actorLink: true },
    system: { characteristics: { Willpower: { value: 3 }, Cunning: { value: 3 } }, stats: { strain: { value: 0, max: 14 }, wounds: { value: 0, max: 14 }, forcePool: { max: 3, value: 0 } }, skills: { Stealth: { rank: 2 }, Vigilance: { rank: 1 }, Survival: { rank: 2 } }, ...system },
  });
  for (const [name, ranks] of Object.entries(talents)) await hero.createEmbeddedDocuments("Item", [{ name, type: "talent", system: { ranks: { ranked: ranks > 1, current: ranks } } }]);
  const foe = await t.actor("nemesis", { name: "Quarry", prototypeToken: { disposition: -1, actorLink: true }, system: { stats: { wounds: { value: 0, max: 20 }, strain: { value: 0, max: 20 }, soak: { value: 2 } } } });
  const beast = await t.actor("rival", { name: "Beast", prototypeToken: { disposition: 1, actorLink: true }, system: { stats: { wounds: { value: 4, max: 20 }, strain: { value: 6, max: 20 } } } });
  const tokens = await t.tokens(hero, foe, beast);
  const combat = fighting ? await fight(t, tokens[0], tokens[1]) : null;
  const target = async (token) => {
    for (const held of [...game.user.targets]) held.setTarget(false, { releaseOthers: false });
    token?.object.setTarget(true, { releaseOthers: true });
    await sleep(50);
  };
  const destiny = async (light) => {
    await game.settings.set("starwarsffg", "dPoolLight", light);
    await game.settings.set("starwarsffg", "dPoolDark", light);
  };
  // the next slot's own combatant takes it
  const next = async () => {
    const { currentCombatant } = await load("helpers/combat-turns.js");
    await combat.nextTurn();
    const turn = combat.turns[combat.turn];
    if (combat.claimSlot && !currentCombatant(combat)) await combat.claimSlot(combat.round, turn.id, turn.id);
    await sleep(350);
  };
  const keys = () => TalentSeeker.pilotEntries(hero).map((entry) => entry.key);
  const held = (actor, start) => actor.effects.filter((effect) => String(effect.flags?.starwarsffg?.tool ?? "").startsWith(start));
  return { TalentSeeker, hero, foe, beast, tokens, combat, target, destiny, next, keys, held };
}
const NO_DICE = { ability: 0, proficiency: 0, difficulty: 0, challenge: 0, boost: 0, setback: 0, force: 0, failure: 0, threat: 0, triumph: 0, despair: 0 };
/** Roll what `open` opens with just these symbols, and press the card's Apply button. */
async function applied(t, open, success) {
  const random = CONFIG.Dice.randomUniform;
  CONFIG.Dice.randomUniform = () => 0.999; // the one blue die is blank
  let message;
  try {
    message = await roll(t, open, { pool: { ...NO_DICE, boost: 1, success } });
  } finally {
    CONFIG.Dice.randomUniform = random;
  }
  const button = await until(() => document.querySelector(`[data-message-id="${message.id}"] .ffg-talent-action-button`), "the card's Apply button");
  button.click();
  await sleep(500);
  return message;
}
const poolOf = async (open, { tick = null } = {}) => {
  open();
  const app = await until(() => foundry.applications.instances.get("roll-builder"), "the roll window");
  await until(() => app.rendered, "the roll window to draw");
  await sleep(100);
  const plain = foundry.utils.deepClone({ ...app.dicePool });
  const text = rootOf(app).textContent.replace(/\s+/g, " ");
  if (tick) {
    const label = [...rootOf(app).querySelectorAll("label")].find((one) => tick.test(one.textContent));
    label?.querySelector("input")?.click();
    await sleep(100);
  }
  const after = foundry.utils.deepClone({ ...app.dicePool });
  await app.close({ animate: false });
  await until(() => !foundry.applications.instances.get("roll-builder"), "the roll window to close");
  return { plain, after, text };
};
const skillRoll = async (actor, skill) => {
  const root = await openSheet(actor);
  const row = root.querySelector(`[data-ability="${skill}"] .roll-button`);
  if (!row) throw new Error(`no ${skill} row on the sheet`);
  return () => (row.isConnected ? row : rootOf(actor.sheet).querySelector(`[data-ability="${skill}"] .roll-button`)).click();
};

test("seeker: Marked for Death (Improved) costs the marker strain and the target a failure", async (t) => {
  const { default: ForceTalents } = await load("helpers/force-talents.js");
  const { TalentSeeker, hero, foe, tokens, target, held } = await seeker(t, { "Marked for Death": 1, "Marked for Death (Improved)": 1 });
  await TalentSeeker.run(hero, "se-marked");
  t.equal(hero.system.stats.strain.value, 0, "strain with nobody marked");
  await target(tokens[1]);
  const mark = ForceTalents.pilotEntries(hero).find((entry) => /^Marked for Death$/.test(entry.talent));
  t.ok(mark, "no Marked for Death entry");
  await ForceTalents.run(hero, mark.key, {});
  await until(() => held(foe, "talent-tf-marked").length, "the mark");
  await target(null);
  const open = await skillRoll(foe, "Perception");
  const { plain, after } = await poolOf(open, { tick: /Seeker suffers 1 strain/ });
  t.equal(after.failure - plain.failure, 1, "the tick box's failure");
  await TalentSeeker.run(hero, "se-marked");
  await sleep(200);
  t.equal([hero.system.stats.strain.value, held(foe, "talent-se-faltering").length], [1, 1], "strain and marker");
  const later = await poolOf(open);
  t.equal(later.plain.failure - plain.failure, 1, "the waiting failure");
  t.ok(!/Seeker suffers 1 strain/.test(later.text), "offered twice");
});

test("seeker: Relentless Focus ends and keeps off immobilized and staggered", async (t) => {
  const { MARKER, STATUS, applyStatusLocal } = await load("helpers/status-effects.js");
  const { TalentSeeker, hero, foe, destiny, held, combat } = await seeker(t, { "Relentless Focus": 1 });
  const before = ["dPoolLight", "dPoolDark"].map((key) => game.settings.get("starwarsffg", key));
  try {
    await destiny(2);
    const hinder = async () => {
      await applyStatusLocal(hero, { statusId: STATUS.immobilized });
      await applyStatusLocal(hero, { key: MARKER.staggered, name: "Staggered", img: "icons/svg/daze.svg" });
      await sleep(150);
      return [hero.statuses.has(STATUS.immobilized), held(hero, MARKER.staggered).length + hero.effects.filter((effect) => effect.flags?.starwarsffg?.tool === MARKER.staggered).length > 0];
    };
    t.equal(await hinder(), [true, true], "hindered");
    await TalentSeeker.run(hero, "se-relentlessFocus");
    await sleep(300);
    t.equal([hero.statuses.has(STATUS.immobilized), hero.effects.some((effect) => effect.flags?.starwarsffg?.tool === MARKER.staggered)], [false, false], "after it");
    t.equal(await hinder(), [false, false], "immune");
    t.equal(Number(game.settings.get("starwarsffg", "dPoolLight")) + Number(game.settings.get("starwarsffg", "dPoolDark")), 4, "the pool's size");
    t.ok(Number(game.settings.get("starwarsffg", "dPoolLight")) !== 2, "no Destiny Point spent");
    t.ok(TalentSeeker.pilotEntries(hero).find((entry) => entry.key === "se-relentlessFocus").used, "not stamped");
    t.ok(foe && combat.started, "the fight");
  } finally {
    await game.settings.set("starwarsffg", "dPoolLight", before[0]);
    await game.settings.set("starwarsffg", "dPoolDark", before[1]);
  }
});

test("seeker: Sudden Death hits with a weapon that reaches", async (t) => {
  const { TalentSeeker, hero, foe, tokens, target } = await seeker(t, { "Sudden Death": 1 });
  await target(tokens[1]);
  await TalentSeeker.run(hero, "se-suddenDeath");
  t.ok(t.notices.some((notice) => /No equipped weapon/.test(notice.message)), "rolled without a weapon");
  await t.owned(hero, "weapon", { name: "Blade", system: { skill: { value: "Melee" }, damage: { value: 6 }, range: { value: "Engaged" }, equippable: { equipped: true }, characteristic: { value: "" } } });
  await applied(t, () => TalentSeeker.run(hero, "se-suddenDeath"), 2);
  t.equal(foe.system.stats.wounds.value, 6 - foe.system.stats.soak.value, "wounds: base damage less soak");
  t.ok(TalentSeeker.pilotEntries(hero).find((entry) => entry.key === "se-suddenDeath").used, "not stamped");
  // far off: the blade cannot, a rifle can
  await tokens[1].update({ x: 1900, y: 1900 }, { animate: false });
  await sleep(200);
  const band = game.ffg.RangeBands?.measure?.(tokens[0].object, tokens[1].object)?.band;
  const reach = TalentSeeker._strikeWeapons(hero, tokens[1]).map((item) => item.name);
  if (band && !["engaged", "short"].includes(band)) t.equal(reach, [], "a blade from afar");
  await t.owned(hero, "weapon", { name: "Rifle", system: { skill: { value: "Ranged-Heavy" }, damage: { value: 9 }, range: { value: "Extreme" }, equippable: { equipped: true }, characteristic: { value: "" } } });
  t.ok(TalentSeeker._strikeWeapons(hero, tokens[1]).some((item) => item.name === "Rifle"), "the rifle does not reach");
  const before = foe.system.stats.wounds.value;
  const rifle = hero.items.getName("Rifle");
  await rifle.update({ "flags.starwarsffg.config.magazineSize": 6 });
  await TalentSeeker._strike(hero, { targetUuid: tokens[1].uuid });
  await sleep(300);
  t.equal([foe.system.stats.wounds.value - before, game.ffg.SpecialAmmo.rounds(rifle)?.count], [9 - foe.system.stats.soak.value, 5], "the rifle's hit and its round");
});

test("seeker: Cloaked in the Force commits up to Stealth and hides the character", async (t) => {
  const { default: ForceTalents } = await load("helpers/force-talents.js");
  const { hero, foe, tokens, target, held } = await seeker(t, { "Cloaked in the Force": 1 });
  const entry = () => ForceTalents.pilotEntries(hero).find((one) => one.talent === "Cloaked in the Force");
  t.ok(entry()?.maneuver, "no maneuver in the Pilot");
  await target(tokens[0]);
  const open = await skillRoll(foe, "Perception");
  const before = await poolOf(open);
  const running = ForceTalents.run(hero, entry().key, {});
  const dialog = await until(() => [...foundry.applications.instances.values()].find((app) => app.options.window.title === "Cloaked in the Force" && app.rendered), "the window");
  const dice = dialog.element.querySelector('[name="dice"]');
  t.equal(Number(dice.max), 2, "the most dice: Stealth ranks");
  dice.value = "2";
  dialog.element.querySelector('[name="where"]').value = "wild";
  dialog.element.querySelector('button[type="submit"]').click();
  await running;
  await sleep(300);
  t.equal(hero.system.stats.forcePool.value, 2, "dice committed");
  const seen = await poolOf(open);
  t.equal([seen.plain.failure - before.plain.failure, seen.plain.threat - before.plain.threat], [2, 2], "on Perception");
  const other = await poolOf(await skillRoll(foe, "Charm"));
  t.equal([other.plain.failure, other.plain.threat], [0, 0], "on Charm");
  await hero.update({ "system.stats.forcePool.value": 0 });
  await until(() => !held(hero, "talent-tf-").length, "the end with the dice taken back");
});

test("seeker: the Animal Companion is chosen, healed and protected", async (t) => {
  const { default: AnimalCompanion } = await load("helpers/animal-companion.js");
  const { default: ItemRules } = await load("helpers/item-rules.js");
  const { default: DiceHelpers } = await load("helpers/dice-helpers.js");
  const { TalentSeeker, hero, foe, beast, tokens, target } = await seeker(t, { "Animal Companion": 1 });
  await target(tokens[2]);
  const heal = await skillRoll(hero, "Medicine");
  const before = await poolOf(heal);
  const running = TalentSeeker.run(hero, "se-companion");
  const dialog = await until(() => [...foundry.applications.instances.values()].find((app) => app.options.window.title === "Animal Companion" && app.rendered), "the window");
  t.ok(dialog.element.querySelector(`input[value="${beast.uuid}"]`).checked, "the target is not ticked");
  dialog.element.querySelector('button[type="submit"]').click();
  await running;
  t.equal(AnimalCompanion.list(hero).map((one) => one.name), ["Beast"], "the companion");
  const upgrades = (pool) => pool.proficiency - before.plain.proficiency + (pool.ability + pool.proficiency - before.plain.ability - before.plain.proficiency);
  t.ok(upgrades((await poolOf(heal)).plain) >= 1, "Medicine is not upgraded");
  const sooth = await poolOf(await skillRoll(hero, "Survival"), { tick: /soothe or heal Beast/ });
  t.ok(sooth.after.proficiency > sooth.plain.proficiency || sooth.after.ability > sooth.plain.ability, "Survival's tick box does nothing");
  const blade = await t.owned(foe, "weapon", { name: "Claw", system: { skill: { value: "Melee" }, damage: { value: 6 }, crit: { value: 3 }, characteristic: { value: "" } } });
  const figures = () => [ItemRules.critRatingAgainst(3, beast, { item: blade }), DiceHelpers.getDefenseDice({ value: "Melee" }, blade) - (Number(beast.system.stats.defence.melee) || 0)];
  t.equal(figures(), [3, 0], "the base talent");
  await hero.createEmbeddedDocuments("Item", [{ name: "Animal Companion (Improved)", type: "talent" }, { name: "Animal Companion (Supreme)", type: "talent" }]);
  await sleep(100);
  t.equal(figures(), [4, game.settings.get("starwarsffg", "useDefense") ? 2 : 0], "Improved and Supreme");
  const { text } = await poolOf(() => DiceHelpers.rollItem(blade.id, foe.id));
  t.ok(/Critical rating 1 higher/.test(text) && /Beast has 2 more defense/.test(text), "the attack's window says nothing of it");
});

test("seeker: Animal Handler upgrades the creature's next check, twice a round when Improved", async (t) => {
  const { TalentSeeker, hero, beast, tokens, target, held, keys } = await seeker(t, { "Animal Handler": 1, "Animal Handler (Improved)": 1, "Animal Handler (Supreme)": 1 });
  await target(tokens[2]);
  const before = await poolOf(await skillRoll(beast, "Brawl"));
  let maneuvers = 0;
  await TalentSeeker.run(hero, "se-animalHandler", { spendManeuver: async () => !!++maneuvers });
  await sleep(300);
  t.equal([maneuvers, hero.system.stats.strain.value, beast.system.stats.wounds.value], [1, 1, 4], "the maneuver");
  await TalentSeeker.run(hero, "se-animalHandlerQuick", { spendManeuver: async () => !!++maneuvers });
  await sleep(300);
  t.equal([maneuvers, hero.system.stats.strain.value], [1, 3], "the incidental: no maneuver, 1 strain more");
  await target(null);
  const after = await poolOf(await skillRoll(beast, "Brawl"));
  const weight = (pool) => pool.ability + 2 * pool.proficiency;
  t.ok(weight(after.plain) >= weight(before.plain) + 2, `two upgrades: ${weight(before.plain)} -> ${weight(after.plain)}`);
  t.ok(TalentSeeker.pilotEntries(hero).filter((entry) => entry.key.startsWith("se-animalHandler")).every((entry) => entry.used), `not used up: ${keys()}`);
  t.ok(!held(beast, "talent-se-").length, "a marker of its own");
});

test("seeker: Empowered Companion shares what is on the character, and what comes", async (t) => {
  const { default: AnimalCompanion } = await load("helpers/animal-companion.js");
  const { mark } = await load("helpers/talent-tactics.js");
  const { AE_TYPES } = await load("config/ffg-active-effect-types.js");
  const { TalentSeeker, hero, beast, destiny, held, next } = await seeker(t, { "Animal Companion": 1, "Empowered Companion": 1 });
  const before = ["dPoolLight", "dPoolDark"].map((key) => game.settings.get("starwarsffg", key));
  try {
    await destiny(2);
    await AnimalCompanion.choose(hero, [beast.uuid]);
    const change = (key) => [{ key, type: AE_TYPES.ADD, value: "2" }];
    await mark(hero, { key: "talent-tc-one", name: "One", changes: change("system.stats.soak.value"), life: { encounter: true } });
    const soak = beast.system.stats.soak.value;
    await TalentSeeker.run(hero, "se-empoweredCompanion");
    await until(() => held(beast, "talent-se-copy").length === 1, "the copy");
    t.equal(beast.system.stats.soak.value - soak, 2, "soak");
    await mark(hero, { key: "talent-tc-two", name: "Two", changes: change("system.stats.defence.melee"), life: { encounter: true } });
    await until(() => held(beast, "talent-se-copy").length === 2, "the later one's copy");
    await hero.effects.find((effect) => effect.name === "One").delete();
    await until(() => held(beast, "talent-se-copy").length === 1, "the end of the first");
    await until(() => beast.system.stats.soak.value === soak, "soak back");
    // the character's next turn over: gone
    await next();
    await next();
    t.equal(held(hero, "talent-se-empowered").length, 1, "the marker in the character's next turn");
    await next();
    t.equal(held(hero, "talent-se-empowered").length, 0, "the marker once it is over");
    await until(() => !held(beast, "talent-se-copy").length, "the copies to go");
  } finally {
    await game.settings.set("starwarsffg", "dPoolLight", before[0]);
    await game.settings.set("starwarsffg", "dPoolDark", before[1]);
  }
});

test("seeker: Nature's Fury hurts whoever is or comes to be engaged, once a round", async (t) => {
  const { default: RangeBands } = await load("helpers/range-bands.js");
  const { TalentSeeker, hero, foe, beast, tokens, combat, next, held } = await seeker(t, { "Nature's Fury": 1 });
  const wounds = (actor) => Number(actor.system.stats.wounds.value);
  await tokens[1].update({ x: 1900, y: 1900 }, { animate: false });
  await tokens[2].update({ x: 1900, y: 100 }, { animate: false });
  await sleep(200);
  t.ok(RangeBands.measure(tokens[0].object, tokens[1].object).band !== "engaged", "the far corner counts as engaged");
  await applied(t, () => TalentSeeker.run(hero, "se-naturesFury"), 2);
  t.equal([held(hero, "talent-se-natures-fury").length, wounds(foe), wounds(beast)], [1, 0, 4], "nobody near");
  await tokens[1].update({ x: 600, y: 500 }, { animate: false });
  await until(() => wounds(foe) === 3, "the wounds of coming near");
  await tokens[1].update({ x: 1900, y: 1900 }, { animate: false });
  await sleep(200);
  await tokens[1].update({ x: 600, y: 500 }, { animate: false });
  await sleep(300);
  t.equal(wounds(foe), 3, "twice in a round");
  const round = combat.round;
  await next(); // the foe's turn, the same round
  t.equal(wounds(foe), 3, "its turn in the same round");
  await next(); // the character's
  t.equal([combat.round, wounds(foe), wounds(hero)], [round + 1, 3, 0], "the character's turn");
  await next(); // the foe's
  t.equal(wounds(foe), 6, "the start of its turn");
  await next();
  await next(); // two rounds on, the character's turn is over
  t.equal([held(hero, "talent-se-natures-fury").length, wounds(foe)], [0, 6], "after two rounds");
});

test("seeker: Soothing Tone gives the beast strain back", async (t) => {
  const { TalentSeeker, hero, beast, tokens, target } = await seeker(t, { "Soothing Tone": 1 });
  await TalentSeeker.run(hero, "se-soothingTone");
  t.ok(t.notices.some((notice) => /Target the beast/.test(notice.message)), "no beast");
  await target(tokens[2]);
  const before = { strain: beast.system.stats.strain?.value, wounds: beast.system.stats.wounds.value };
  await applied(t, () => TalentSeeker.run(hero, "se-soothingTone"), 3);
  const now = { strain: beast.system.stats.strain?.value, wounds: beast.system.stats.wounds.value };
  t.equal((before.strain ?? 0) - (now.strain ?? 0) + before.wounds - now.wounds, 3, "recovered");
});

test("conditions: a shorter one never cuts a longer one short", async (t) => {
  const { applyStatusLocal, removeStatusLocal, MARKER, STATUS } = await load("helpers/status-effects.js");
  const { hero, enemy, own, other } = await duel(t);
  const combat = await fight(t, own, other);
  const held = (actor) => actor.effects.filter((effect) => effect.flags?.starwarsffg?.tool === MARKER.staggered);
  const expiry = () => held(enemy)[0]?.flags.starwarsffg.expiry;
  await applyStatusLocal(enemy, { key: MARKER.staggered, name: "Staggered", rounds: 3, flags: { from: "first" } });
  await applyStatusLocal(enemy, { key: MARKER.staggered, name: "Staggered", untilEndOfTurn: true, flags: { from: "second" } });
  t.equal([held(enemy).length, expiry().type, held(enemy)[0].flags.starwarsffg.from], [1, "rounds", "first"], "the shorter stagger");
  await applyStatusLocal(enemy, { key: MARKER.staggered, name: "Staggered", rounds: 5 });
  t.equal(expiry().endRound > combat.round + 3, true, "the longer one");
  // Force powers name it like a status: the same marker, with its name and picture
  await held(enemy)[0].delete();
  await applyStatusLocal(enemy, { statusId: MARKER.staggered, untilEndOfNextTurn: true, extraTurns: 2, turnOf: hero.uuid });
  t.equal([held(enemy).length, held(enemy)[0].name, expiry().extra], [1, game.i18n.localize("SWFFG.Status.Staggered"), 2], "asked for as a status");
  // what only the old lifetime had does not stay in the new one
  await applyStatusLocal(enemy, { key: MARKER.staggered, name: "Staggered", rounds: 9 });
  t.equal([expiry().type, expiry().extra, expiry().turnOf], ["rounds", undefined, undefined], "a new lifetime");
  t.equal([await removeStatusLocal(enemy, MARKER.staggered), held(enemy).length], [true, 0], "taken off");
  // held until somebody takes it off
  await applyStatusLocal(enemy, { statusId: STATUS.immobilized });
  await applyStatusLocal(enemy, { statusId: STATUS.immobilized, untilEndOfTurn: true });
  const effect = enemy.effects.find((one) => one.statuses.has(STATUS.immobilized));
  t.ok(effect && !effect.flags?.starwarsffg?.expiry, "a lasting Immobilized got an end");
});

test("force powers: ending one leaves a stagger somebody already had for longer", async (t) => {
  const { applyStatusLocal, MARKER } = await load("helpers/status-effects.js");
  const { putAll, takeBack } = await load("helpers/force-effects.js");
  const { hero, enemy, own, other } = await duel(t);
  await fight(t, own, other);
  const held = () => enemy.effects.filter((effect) => effect.flags?.starwarsffg?.tool === MARKER.staggered).length;
  const ctx = { actor: hero, power: { name: "Test Power", id: null }, list: [], kind: "test" };
  const spec = { statusId: MARKER.staggered, life: { untilEndOfNextTurn: true, turnOf: enemy.uuid }, sustain: false };
  const marks = await putAll(ctx, [{ actor: enemy, name: enemy.name }], spec);
  t.equal([held(), marks.length], [1, 1], "the power's own");
  await takeBack(marks);
  t.equal(held(), 0, "taken back");
  await applyStatusLocal(enemy, { key: MARKER.staggered, name: "Staggered", rounds: 6 });
  await takeBack(await putAll(ctx, [{ actor: enemy, name: enemy.name }], spec));
  t.equal(held(), 1, "the longer stagger");
  // a longer one put on after the power's: the power ending leaves that one too
  await enemy.deleteEmbeddedDocuments("ActiveEffect", enemy.effects.map((effect) => effect.id));
  const shorter = await putAll(ctx, [{ actor: enemy, name: enemy.name }], spec);
  await applyStatusLocal(enemy, { key: MARKER.staggered, name: "Staggered", rounds: 6 });
  t.equal(enemy.effects.contents[0].flags.starwarsffg.forceFx, undefined, "whose stagger it is");
  await takeBack(shorter);
  t.equal(held(), 1, "the stagger that took over");
});

test("substances: Wracking Venom adds to strain alone, and Blooded (Improved) ends what a poison holds", async (t) => {
  const { default: Substances } = await load("helpers/substances.js");
  const { applyStatusLocal, MARKER } = await load("helpers/status-effects.js");
  const actor = await t.actor("character", { system: { characteristics: { Brawn: { value: 3 } }, stats: { wounds: { value: 0, max: 20 }, strain: { value: 0, max: 20 } } } });
  await t.owned(actor, "criticalinjury", { name: "Wracking Venom", flags: { starwarsffg: { wracking: true } } });
  const at = () => [actor.system.stats.wounds.value, actor.system.stats.strain.value];
  await Substances.land(actor, { poison: { name: "Strain Poison", spec: { strain: 3 } }, failed: true });
  t.equal(at(), [0, 5], "strain alone");
  await Substances.land(actor, { poison: { name: "Both Poison", spec: { wounds: 2, strain: 1 } }, failed: true });
  t.equal(at(), [4, 6], "wounds and strain: two more once");
  const staggered = () => actor.effects.filter((effect) => effect.flags?.starwarsffg?.tool === MARKER.staggered).length;
  await Substances.land(actor, { poison: { name: "Stagger Poison", spec: { stagger: 2 } }, failed: true });
  t.equal(staggered(), 1, "staggered by it");
  await Substances.applyCheck(actor, true);
  t.equal(staggered(), 0, "cured");
  await applyStatusLocal(actor, { key: MARKER.staggered, name: "Staggered" });
  await Substances.applyCheck(actor, true);
  t.equal(staggered(), 1, "a stagger of another kind");
});

test("rolls: a skill used in place of a social one meets what the social one would have", async (t) => {
  const { default: OpposedCheck } = await load("helpers/opposed-check.js");
  const foe = await t.actor("nemesis", { system: { characteristics: { Willpower: { value: 4 }, Presence: { value: 3 } } } });
  const opponents = [{ actor: foe, name: foe.name, document: { disposition: -1 } }];
  const check = (...skills) => {
    const state = { opponents, choice: undefined };
    return skills.map((skill) => OpposedCheck.dice(state, skill, 2).difficulty);
  };
  t.equal(check("Coercion", "Ranged-Light"), [4, 4], "Under The Gun");
  t.equal(check("Charm", "Coercion"), [3, 4], "a social skill brings its own");
  t.equal(check("Athletics", "Stealth"), [2, 2], "nothing social about it");
});

test("talents: a recovery with nothing to recover is not used up", async (t) => {
  const { default: TalentTactics } = await load("helpers/talent-tactics.js");
  const actor = await t.actor("character", { system: { stats: { wounds: { value: 0, max: 12 }, strain: { value: 0, max: 12 } } } });
  await actor.createEmbeddedDocuments("Item", [{ name: "Toughened", type: "talent", system: { ranks: { ranked: true, current: 2 } } }, { name: "Toughened (Improved)", type: "talent" }]);
  const said = new Set(game.messages.keys());
  await TalentTactics.run(actor, "tc-toughenedImproved");
  t.ok(!Object.keys(actor.flags?.starwarsffg?.talentUses ?? {}).length, "the use was spent on nothing");
  await actor.update({ "system.stats.wounds.value": 5 });
  await TalentTactics.run(actor, "tc-toughenedImproved");
  t.equal(actor.system.stats.wounds.value, 3, "wounds");
  const line = game.messages.find((message) => !said.has(message.id))?.content ?? "";
  t.ok(/2 wounds/.test(line) && !/strain/.test(line), line);
});

test("conditions: an icon that only shows a count is none to end", async (t) => {
  const { endStatuses } = await load("helpers/force-rules.js");
  const { applyStatusLocal, STATUS } = await load("helpers/status-effects.js");
  const hero = await t.actor("character", HERO);
  await hero.createEmbeddedDocuments("ActiveEffect", [{ name: "Stimpacks used", img: "icons/svg/regen.svg", statuses: ["abcdefghij012345"], flags: { "ffg-star-wars-enhancements": { statusIcon: "icons/svg/regen.svg" } } }]);
  t.equal(await endStatuses({ actor: hero, name: hero.name }, 1, "Test"), null, "with nothing but the icon");
  await applyStatusLocal(hero, { statusId: STATUS.immobilized });
  const ended = endStatuses({ actor: hero, name: hero.name }, 1, "Test");
  const dialog = await until(() => windows().find((app) => app.title === "Test"), "the conditions to choose from");
  t.equal(rootOf(dialog).querySelectorAll("input[type=checkbox], input[type=radio]").length, 1, "conditions offered");
  await dialog.close();
  await ended;
});

test("Force powers: a conjuring card is drawn again once the item's marker is there (6.0.45)", async (t) => {
  const actor = await t.actor("character", HERO);
  const item = await t.owned(actor, "gear", { name: "Conjured Tool" });
  // as on a player's client: the card says what was conjured before the marker the GM put on has arrived
  const message = await ChatMessage.create({ content: "Conjure", flags: { starwarsffg: { forceActivations: { applied: [{ id: "one", key: "conjure", line: "Conjured", marks: [{ uuid: actor.uuid, key: "talent-fx-conjure-test" }] }] } } } });
  const drawn = [];
  const draw = ui.chat.updateMessage;
  ui.chat.updateMessage = function (one, ...rest) {
    drawn.push(one.id);
    return draw.call(this, one, ...rest);
  };
  try {
    await actor.createEmbeddedDocuments("ActiveEffect", [{ name: "Conjured", flags: { starwarsffg: { tool: "talent-fx-conjure-test", forceItem: { uuid: item.uuid } } } }]);
    await until(() => drawn.includes(message.id), "the card to be drawn again");
  } finally {
    ui.chat.updateMessage = draw;
  }
});

/** An encounter of linked tokens, the first of them acting; `join` adds another unit with an initiative of its own. */
async function skirmish(t, ...sides) {
  const actors = [];
  for (const side of sides) actors.push(await t.actor(side > 0 ? "character" : "nemesis", { ...HERO, prototypeToken: { disposition: side, actorLink: true } }));
  const late = await t.actor("character", { ...HERO, prototypeToken: { disposition: 1, actorLink: true } });
  const tokens = await t.tokens(...actors, late);
  const combat = await t.make(Combat.implementation, { scene: canvas.scene.id, active: true });
  const join = async (token, initiative) => (await combat.createEmbeddedDocuments("Combatant", [{ tokenId: token.id, sceneId: canvas.scene.id, actorId: token.actorId, initiative }]))[0];
  const units = [];
  for (const [index, token] of tokens.slice(0, -1).entries()) units.push(await join(token, 9 - 2 * index));
  const claim = (unit) => combat.claimSlot(combat.round, combat.turns[combat.turn].id, unit.id);
  return { combat, actors, units, claim, reinforce: () => join(tokens.at(-1), 12) };
}

test("combat: reinforcements do not begin the acting unit's turn again (6.0.46)", async (t) => {
  const { turnKey } = await load("helpers/combat-turns.js");
  const { applyStatusLocal } = await load("helpers/status-effects.js");
  const { default: Hazards } = await load("helpers/hazards.js");
  const { combat, actors, units, claim, reinforce } = await skirmish(t, 1, -1);
  const [hero] = actors;
  const wounds = () => hero.system.stats.wounds.value;
  await Hazards.apply(hero, { kind: "fire", rating: 2 });
  await combat.startCombat();
  await claim(units[0]);
  await until(() => wounds() === 2, "the fire's first round");
  const key = turnKey(combat);
  await applyStatusLocal(hero, { key: "talent-test-turn", name: "This turn", untilEndOfTurn: true });
  const marked = () => hero.effects.some((effect) => effect.flags?.starwarsffg?.tool === "talent-test-turn");
  const turn = combat.turn;
  await reinforce();
  await combat.setFlag("starwarsffg", "test", 1);
  await sleep(200);
  t.ok(combat.turn !== turn, "the slot did not move");
  t.equal([turnKey(combat), wounds(), marked()], [key, 2, true], "the same turn");
  await combat.nextTurn();
  await until(() => !marked(), "the effect to end with the turn");
});

test("combat: a slot that replaces a removed unit's goes on with the turn being taken in it (6.0.46)", async (t) => {
  const { turnKey } = await load("helpers/combat-turns.js");
  const { combat, units, claim } = await skirmish(t, 1, 1, -1);
  await combat.startCombat();
  // the second character acts in the first one's slot, and the first is taken out of the fight
  await claim(units[1]);
  const key = turnKey(combat);
  await combat.removeCombatantOnly(units[0].id);
  await sleep(200);
  t.ok(!combat.combatants.has(units[0].id), "the unit is still there");
  t.equal(turnKey(combat), key, "the turn");
});

test("conditions: a turn nobody claims still ends what waits for it (6.0.46)", async (t) => {
  const { applyStatusLocal, MARKER } = await load("helpers/status-effects.js");
  const { combat, actors } = await skirmish(t, 1, -1);
  const [hero, foe] = actors;
  await combat.startCombat();
  await applyStatusLocal(foe, { statusId: MARKER.staggered, untilEndOfNextTurn: true });
  await applyStatusLocal(foe, { key: "talent-test-long", name: "Two turns", untilEndOfNextTurn: true, extraTurns: 1 });
  await applyStatusLocal(hero, { key: "talent-test-start", name: "Until the foe acts", untilNextTurnStart: true, turnOf: foe.uuid });
  const held = () => [foe, hero].map((actor) => actor.effects.filter((effect) => effect.flags?.starwarsffg?.expiry).map((effect) => effect.name));
  const toRound = async (round) => {
    while (combat.round < round) await combat.nextTurn();
    await sleep(200);
  };
  const all = held();
  await toRound(2);
  t.equal(held(), all, "in the round its turn is due");
  await toRound(3);
  t.equal(held(), [["Two turns"], []], "after that round");
  await toRound(4);
  t.equal(held(), [[], []], "a round later");
});

test("combat: a turn is begun once, also for a client that has just loaded (6.0.46)", async (t) => {
  const { TurnWatch } = await load("helpers/combat-turns.js");
  const { combat, actors, units, claim } = await skirmish(t, 1, -1);
  const watch = new TurnWatch();
  t.equal(watch.begins(combat), null, "before the fight");
  await combat.startCombat();
  t.equal(watch.begins(combat), null, "a slot nobody has claimed");
  await claim(units[0]);
  t.equal(watch.begins(combat)?.uuid, actors[0].uuid, "the claimed slot");
  t.equal(watch.begins(combat), null, "the same turn again");
  t.equal(new TurnWatch().begins(combat), null, "after a reload");
  await combat.nextTurn();
  await claim(units[1]);
  t.equal(watch.begins(combat)?.uuid, actors[1].uuid, "the next turn");
  await combat.previousTurn();
  t.equal(watch.begins(combat), null, "a turn stepped back to");
});

test("spend results: dice for the next ally follow a slot that has moved (6.0.46)", async (t) => {
  const { default: SpendResults } = await load("helpers/spend-results.js");
  const { combat, actors, units, claim, reinforce } = await skirmish(t, 1, 1, -1);
  await combat.startCombat();
  await claim(units[0]);
  await combat.setFlag("starwarsffg", "pendingNextCheck", [{ id: "test", kind: "boost", slotId: units[1].id, round: 1, index: 1, side: 1, by: actors[0].uuid }]);
  await reinforce();
  t.equal(SpendResults._handOverEntries(combat, actors[1]).length, 0, "while the first one acts");
  await combat.nextTurn();
  t.equal([combat.turns[combat.turn].id, SpendResults._handOverEntries(combat, actors[1]).length], [units[1].id, 1], "once its slot is up");
});

test("Force powers: what somebody keeps up ends when they are taken off the scene or defeated (6.0.46)", async (t) => {
  const hero = await t.actor("character", HERO);
  const casters = [];
  for (const type of ["nemesis", "nemesis", "nemesis", "character"]) casters.push(await t.actor(type, { prototypeToken: { actorLink: true }, system: { stats: { forcePool: { value: 1, max: 2 } } } }));
  const tokens = await t.tokens(...casters);
  await tokens[0].update({ actorLink: false });
  for (const [index, token] of tokens.entries()) {
    const tool = `talent-fp-test${index}`;
    await token.actor.createEmbeddedDocuments("ActiveEffect", [{ name: "Committed 1", flags: { starwarsffg: { tool, dice: 1, forcePower: { item: "x", key: "x" } } } }]);
    await hero.createEmbeddedDocuments("ActiveEffect", [{ name: `Held ${index}`, flags: { starwarsffg: { tool: `talent-fx-test${index}`, forceSustain: tool, forceFx: { user: token.actor.uuid, item: "x", power: "Bind" } } } }]);
  }
  const held = (what) => until(() => hero.effects.map((effect) => effect.name.slice(-1)).sort().join("") === what, `"${what}" to be left`);
  await tokens[0].delete();
  await held("123");
  await tokens[1].delete();
  await held("23");
  await until(() => casters[1].system.stats.forcePool.value === 0, "its dice to come back");
  await casters[2].toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { active: true });
  await held("3");
  // a player character's token only goes to another scene
  await tokens[3].delete();
  await sleep(200);
  await held("3");
});

test("actors: token settings given with a new actor are kept beside the defaults (6.0.46)", async (t) => {
  const actor = await t.actor("nemesis", { prototypeToken: { actorLink: false, name: "Somebody" } });
  const { actorLink, name, bar2 } = actor.prototypeToken;
  t.equal([actorLink, name, bar2.attribute], [false, "Somebody", "stats.strain"], "link, name and second bar");
});

test("combat: everything that hurts at the start of a turn is counted (6.0.46)", async (t) => {
  const { default: Hazards } = await load("helpers/hazards.js");
  const { combat, actors, units, claim } = await skirmish(t, 1, -1);
  const [hero] = actors;
  const wounds = () => hero.system.stats.wounds.value;
  await Hazards.apply(hero, { kind: "fire", rating: 2 });
  await hero.createEmbeddedDocuments("ActiveEffect", [{ name: "Poison", flags: { starwarsffg: { tool: "talent-drug-test", substance: { name: "Poison" }, substanceTicks: [{ wounds: 3, strain: 0 }, { wounds: 3, strain: 0 }] } } }]);
  await hero.createEmbeddedDocuments("Item", [{ name: "Bleeding Out", type: "criticalinjury" }]);
  const before = wounds();
  await combat.startCombat();
  await claim(units[0]);
  await until(() => wounds() >= before + 6, "fire 2, poison 3 and bleeding 1");
  await sleep(300);
  t.equal(wounds(), before + 6, "wounds");
});
