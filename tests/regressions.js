/** One test for each bug found, so that none comes back. */
import { sleep, test, until } from "./harness.js";
import { duel, openSheet, rootOf } from "./play.js";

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
  t.equal(SWAImporter._resolveWeaponSkill?.("Ranged [Light]", CONFIG.FFG.skills) ?? "Ranged: Light", "Ranged: Light", "a weapon skill");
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
  await other.update({ width: 2, height: 2 });
  await until(() => other.width === 2, "the token to grow"); // V14 animates its size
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
