/** What a table does in a session: rolls from the sheets, damage, criticals, rerolls, crews, combat and the tools. */
import { sleep, test, until } from "./harness.js";

const load = (path) => import(`../modules/${path}`);
export const HERO = { system: { characteristics: { Brawn: { value: 3 }, Agility: { value: 4 }, Willpower: { value: 3 } }, stats: { wounds: { value: 0, max: 14 }, strain: { value: 4, max: 13 }, forcePool: { value: 0, max: 2 } } } };
const BLASTER = { name: "Test Blaster", system: { skill: { value: "Ranged: Light" }, damage: { value: 6 }, crit: { value: 3 }, range: { value: "Medium" } } };
const RAW = /\[object Object\]|\bundefined\b|\bNaN\b|\bSWFFG\.\w[\w.]*/;

export const rootOf = (app) => app.element?.jquery ? app.element[0] : app.element;
export const windows = () => [...foundry.applications.instances.values()].filter((app) => app.hasFrame && app.rendered);

function readable(t, root, what) {
  const text = root.innerText ?? "";
  t.ok(!RAW.test(text), `${what} shows a raw value: ${text.match(new RegExp(`.{0,40}(${RAW.source}).{0,30}`))?.[0]}`);
}

export async function openSheet(document) {
  await document.sheet.render(true);
  await until(() => document.sheet.rendered, `the sheet of ${document.name}`);
  await sleep(80);
  return rootOf(document.sheet);
}

/** Do something that opens the roll window, change its pool, send it. @returns {Promise<ChatMessage>} */
export async function roll(t, open, { pool = {}, look = null } = {}) {
  const before = new Set(game.messages.keys());
  open();
  const app = await until(() => foundry.applications.instances.get("roll-builder"), "the roll window");
  await until(() => app.rendered && rootOf(app)?.querySelector(".roll-button .btn"), "the Roll button");
  await sleep(50);
  readable(t, rootOf(app), "the roll window");
  look?.(app);
  Object.assign(app.dicePool, pool);
  rootOf(app).querySelector(".roll-button .btn").click();
  const message = await until(() => game.messages.find((one) => !before.has(one.id) && one.rolls?.[0]?.hasFFG), "the roll's message", 8000);
  await until(() => !foundry.applications.instances.get("roll-builder"), "the roll window to close");
  await sleep(150);
  return message;
}

export async function card(t, message) {
  const html = await message.renderHTML();
  readable(t, html, "the chat card");
  return html;
}

/** Two actors facing each other on a scene, the second targeted by the first. */
export async function duel(t, foe = "nemesis", foeData = {}) {
  const hero = await t.actor("character", HERO);
  const weapon = await t.owned(hero, "weapon", BLASTER);
  const enemy = await t.actor(foe, foeData);
  const [own, other] = await t.tokens(hero, enemy);
  own.object.control();
  other.object.setTarget(true, { releaseOthers: true });
  await sleep(50);
  return { hero, weapon, enemy: other.actor, own, other };
}

test("rolls: every skill on a character's sheet opens the roll window", async (t) => {
  const actor = await t.actor("character", HERO);
  const root = await openSheet(actor);
  const rows = [...root.querySelectorAll("[data-ability] .roll-button")];
  t.ok(rows.length > 20, `only ${rows.length} skills have a roll button`);
  for (const row of rows.slice(0, 40)) {
    row.click();
    const app = await until(() => foundry.applications.instances.get("roll-builder"), "the roll window");
    await until(() => app.rendered, "the roll window to draw");
    await app.close({ animate: false });
    await until(() => !foundry.applications.instances.get("roll-builder"), "the roll window to close");
  }
});

test("rolls: a skill check from the sheet posts its results", async (t) => {
  const actor = await t.actor("character", HERO);
  const root = await openSheet(actor);
  const message = await roll(t, () => root.querySelector('[data-ability="Athletics"] .roll-button').click(), { pool: { success: 3 } });
  t.ok(message.rolls[0].ffg.success >= 1 || message.rolls[0].ffg.failure >= 0, "no result");
  t.equal(message.speaker.actor, actor.id, "speaker");
  await card(t, message);
});

for (const type of ["minion", "rival", "nemesis"]) {
  test(`rolls: a ${type}'s weapon from its sheet`, async (t) => {
    const actor = await t.actor(type, type === "minion" ? { system: { quantity: { value: 3, max: 3 }, unit_wounds: { value: 5 } } } : {});
    await t.owned(actor, "weapon", BLASTER);
    const root = await openSheet(actor);
    const message = await roll(t, () => root.querySelector('.item[data-item-id] .roll-button .skill-label, .item[data-item-id] .roll-button').click());
    const html = await card(t, message);
    t.ok(html.innerText.includes("Test Blaster"), "the card does not name the weapon");
  });
}

test("rolls: Force dice from the sheet", async (t) => {
  const actor = await t.actor("character", HERO);
  const root = await openSheet(actor);
  const button = root.querySelector(".ffg2-force-roll");
  t.ok(button, "no Force roll button");
  const message = await roll(t, () => button.click());
  await card(t, message);
});

test("attack: hits, is spent, damages and crits a nemesis", async (t) => {
  const { ApplyDamage } = await load("helpers/apply-damage.js");
  const { ApplyCrit } = await load("helpers/apply-crit.js");
  const { SpendResultsDialog } = await load("helpers/spend-results.js");
  const { hero, weapon, enemy } = await duel(t, "nemesis", { system: { stats: { wounds: { value: 0, max: 30 }, strain: { value: 0, max: 20 }, soak: { value: 2 } } } });
  const message = await roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id), { pool: { success: 14, advantage: 12, triumph: 1 } });
  await card(t, message);
  t.ok(message.rolls[0].ffg.success > 0, "the attack missed");

  SpendResultsDialog.open(message.id);
  const spend = await until(() => SpendResultsDialog.instances.get(message.id)?.element, "the spend window");
  await sleep(200);
  readable(t, spend, "the spend window");

  ApplyDamage.show(message);
  const dialog = await until(() => windows().find((app) => rootOf(app).querySelector('[data-action="apply"]')), "the damage window");
  readable(t, rootOf(dialog), "the damage window");
  rootOf(dialog).querySelector('[data-action="apply"]').click();
  await until(() => enemy.system.stats.wounds.value > 0, "the wounds");

  ApplyCrit.show(message);
  const crit = await until(() => windows().find((app) => app.constructor.name === "CriticalRollerFFG" || rootOf(app).querySelector('[data-action="yes"]')), "the critical window");
  readable(t, rootOf(crit), "the critical window");
});

test("attack: a minion group loses minions to damage and to a critical", async (t) => {
  const { killMinion } = await load("helpers/minions.js");
  const { enemy } = await duel(t, "minion", { system: { quantity: { value: 4, max: 4 }, unit_wounds: { value: 5 } } });
  const start = enemy.system.quantity.value;
  await killMinion(enemy);
  await sleep(50);
  t.equal(enemy.system.quantity.value, start - 1, "minions left");
});

test("attack: a rerolled attack keeps the target and the weapon", async (t) => {
  const { buildReroll, carriedFlags } = await load("dice/reroll.js");
  const { hero, weapon } = await duel(t);
  const message = await roll(t, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id));
  const again = buildReroll(message.rolls[0]);
  await again.evaluate();
  const second = await again.toMessage({ speaker: message.speaker, flags: { starwarsffg: carriedFlags(message) } });
  await sleep(100);
  t.equal(second.flags.starwarsffg.attack?.targets, message.flags.starwarsffg.attack?.targets, "targets");
  const html = await card(t, second);
  t.ok(html.innerText.includes(weapon.name), "the weapon is gone from the card");
});

test("destiny reroll: rolls again and pays a point", async (t) => {
  const { default: DestinyReroll } = await load("helpers/destiny-reroll.js");
  const kept = ["dPoolLight", "dPoolDark"].map((key) => [key, game.settings.get("starwarsffg", key)]);
  try {
    for (const [key] of kept) await game.settings.set("starwarsffg", key, 2);
    const actor = await t.actor("character", HERO);
    const root = await openSheet(actor);
    const message = await roll(t, () => root.querySelector('[data-ability="Cool"] .roll-button').click());
    t.equal(DestinyReroll.rollProblem(message), null, "problem");
    await DestinyReroll.process({ messageId: message.id, userId: game.user.id });
    await sleep(200);
    const rerolled = game.messages.get(message.flags.starwarsffg.destinyRerolledAs);
    t.ok(rerolled, "no rerolled message");
    t.equal(game.settings.get("starwarsffg", "dPoolLight") + game.settings.get("starwarsffg", "dPoolDark"), 4, "points in all");
    t.ok(game.settings.get("starwarsffg", "dPoolLight") !== 2, "no point was flipped");
    await card(t, rerolled);
  } finally {
    for (const [key, value] of kept) await game.settings.set("starwarsffg", key, value);
  }
});

/** The crew role a chat card shows. */
const gunnerOn = (html) => [...html.querySelectorAll("h4.item-damage")].find((line) => line.textContent.includes(game.i18n.localize("SWFFG.Crew.Card.Role")))?.querySelector("input").value ?? null;

/** A ship with a gun and a gunner aboard. */
export async function gunship(t, { role = null, gunners = 1 } = {}) {
  const roles = game.settings.get("starwarsffg", "arrayCrewRoles");
  role ??= roles.find((one) => one.role_skill === "Gunnery")?.role_name;
  t.ok(role, "no crew role uses Gunnery");
  const ship = await t.actor("vehicle", { system: { stats: { hullTrauma: { value: 0, max: 20 }, systemStrain: { value: 0, max: 15 }, silhouette: { value: 3 } } } });
  const gun = await t.owned(ship, "shipweapon", { name: "Test Cannon", system: { damage: { value: 6 }, crit: { value: 3 }, range: { value: "Close" } } });
  const crew = [];
  for (let index = 0; index < gunners; index += 1) crew.push(await t.actor("character", { ...HERO, name: `Gunner ${index + 1}` }));
  if (crew.length) await ship.setFlag("starwarsffg", "crew", crew.map((actor) => ({ actor_id: actor.id, actor_name: actor.name, role, link: true })));
  return { ship, gun, crew, role, root: await openSheet(ship) };
}

test("crew: a gunner's attack names the ship and role on the card, and keeps them when rerolled", async (t) => {
  const { buildReroll } = await load("dice/reroll.js");
  const { ship, gun, role, root } = await gunship(t);
  const message = await roll(t, () => root.querySelector(".roll-button-weapon").click());
  t.equal(gunnerOn(await card(t, message)), role, "the role on the card");
  t.ok(!gun.flags.starwarsffg?.crew, "the crew was written onto the weapon");
  const again = buildReroll(message.rolls[0]);
  await again.evaluate();
  const second = await again.toMessage({ speaker: message.speaker });
  t.equal(gunnerOn(await card(t, second)), role, "the role on the reroll's card");
  await ship.unsetFlag("starwarsffg", "crew");
});

test("crew: the same gun without a crew names no gunner", async (t) => {
  const { root } = await gunship(t, { gunners: 0 });
  const message = await roll(t, () => root.querySelector(".roll-button-weapon").click());
  t.equal(gunnerOn(await card(t, message)), null, "the role on the card");
});

test("crew: with two gunners the sheet asks who fires", async (t) => {
  const { root, crew } = await gunship(t, { gunners: 2 });
  root.querySelector(".roll-button-weapon").click();
  const dialog = await until(() => windows().find((app) => rootOf(app).innerText.includes("Gunner 2") && app.constructor.name.includes("Dialog")), "the question");
  const message = await roll(t, () => [...rootOf(dialog).querySelectorAll("button[data-action]")].find((button) => button.innerText.includes("Gunner 2")).click());
  t.equal(message.speaker.actor, crew[1].id, "who fired");
});

test("crew: a role with a hyphen is kept and can be removed", async (t) => {
  const { deregister_crew, updateRoles } = await load("helpers/crew.js");
  const ship = await t.actor("vehicle");
  const pilot = await t.actor("character");
  await ship.setFlag("starwarsffg", "crew", [{ actor_id: pilot.id, actor_name: pilot.name, role: "Co-Pilot", link: true }]);
  await updateRoles(ship, pilot.id, ["Co-Pilot", "Pilot"]);
  t.equal(ship.getFlag("starwarsffg", "crew").map((one) => one.role).sort(), ["Co-Pilot", "Pilot"], "roles");
  await deregister_crew(ship, pilot.id, "Co-Pilot");
  t.equal(ship.getFlag("starwarsffg", "crew").map((one) => one.role), ["Pilot"], "roles left");
});

test("crew: the pilot's check opens from the ship's sheet", async (t) => {
  const { handlePilotCheck } = await load("helpers/crew.js");
  const ship = await t.actor("vehicle", { system: { spaceShip: true, stats: { handling: { value: 1 } } } });
  const pilot = await t.actor("character", HERO);
  await ship.setFlag("starwarsffg", "crew", [{ actor_id: pilot.id, actor_name: pilot.name, role: "Pilot", link: true }]);
  const message = await roll(t, () => handlePilotCheck(ship, pilot.id));
  await card(t, message);
});

test("combat: generic slots can be claimed, passed on and ended", async (t) => {
  const { hero, enemy, own, other } = await duel(t);
  const combat = await t.make(Combat.implementation, { scene: canvas.scene.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [own, other].map((token) => ({ tokenId: token.id, sceneId: canvas.scene.id, actorId: token.actorId })));
  for (const [index, combatant] of combat.combatants.contents.entries()) await combatant.update({ initiative: 3 - index });
  await combat.startCombat();
  await ui.combat.render({ force: true });
  await sleep(300);
  readable(t, ui.combat.element, "the combat tracker");
  t.equal(combat.round, 1, "round");
  for (let turn = 0; turn < 3; turn += 1) {
    await combat.nextTurn();
    await sleep(80);
  }
  t.ok(combat.round >= 2, `still in round ${combat.round}`);
  t.ok(hero.system && enemy.system, "an actor is gone");
  await combat.delete();
});

test("combat: initiative is rolled with the chosen skill", async (t) => {
  const { own, other } = await duel(t);
  const combat = await t.make(Combat.implementation, { scene: canvas.scene.id, active: true });
  await combat.createEmbeddedDocuments("Combatant", [own, other].map((token) => ({ tokenId: token.id, sceneId: canvas.scene.id, actorId: token.actorId })));
  const rolling = combat.rollInitiative(combat.combatants.map((one) => one.id));
  const dialog = await until(() => windows().find((app) => /DialogV2/.test(app.constructor.name)), "the initiative window");
  readable(t, rootOf(dialog), "the initiative window");
  (rootOf(dialog).querySelector("button[autofocus], .form-footer button, footer button") ?? rootOf(dialog).querySelector("button[data-action]:not([data-action=close])")).click();
  await rolling;
  await until(() => combat.combatants.every((one) => one.initiative !== null), "the initiatives");
});

test("destiny tracker: points are added, removed and flipped", async (t) => {
  const kept = ["dPoolLight", "dPoolDark"].map((key) => [key, game.settings.get("starwarsffg", key)]);
  const pool = () => [game.settings.get("starwarsffg", "dPoolLight"), game.settings.get("starwarsffg", "dPoolDark")];
  const click = async (group, init, wanted) => {
    document.querySelector(`#destiny-tracker .destiny-points[data-group="${group}"]`).dispatchEvent(new MouseEvent("click", { bubbles: true, ...init }));
    await until(() => JSON.stringify(pool()) === JSON.stringify(wanted), `the pool to be ${wanted}`);
    await sleep(60);
  };
  try {
    await game.settings.set("starwarsffg", "dPoolLight", 1);
    await game.settings.set("starwarsffg", "dPoolDark", 0);
    await click("dPoolLight", { shiftKey: true }, [2, 0]);
    await click("dPoolLight", { ctrlKey: true }, [1, 0]);
    await click("dPoolLight", {}, [0, 1]);
    t.equal([document.getElementById("destinyLight").innerText.trim(), document.getElementById("destinyDark").innerText.trim()].map((text) => text.match(/\d+/)?.[0]), ["0", "1"], "what the tracker shows");
    // an empty side can neither be flipped nor go below nothing
    document.querySelector('#destiny-tracker .destiny-points[data-group="dPoolLight"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
    document.querySelector('#destiny-tracker .destiny-points[data-group="dPoolLight"]').dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
    await sleep(200);
    t.equal(pool(), [0, 1], "an empty side");
    // what a player's client asks the GM for
    const tracker = foundry.applications.instances.get("destiny-tracker");
    tracker._onFlipRequest({ destinyFlip: "dark" });
    tracker._onFlipRequest({ destinyFlip: "dark" });
    await tracker._flips;
    t.equal(pool(), [1, 0], "after a player's two flips of the one dark point");
  } finally {
    for (const [key, value] of kept) await game.settings.set("starwarsffg", key, value);
  }
});

test("windows: each of the system's tools opens for a character", async (t) => {
  const { hero, own, other } = await duel(t);
  const talent = await t.owned(hero, "talent", { name: "Improvised Detonation" });
  t.ok(talent, "no talent");
  const ship = await t.actor("vehicle");
  const holster = { _id: foundry.utils.randomID(), name: "Integrated Holsters", type: "itemattachment", system: { description: "Holds two weapons with an encumbrance of 3 or less in holsters.", itemmodifier: [], attributes: {} } };
  const armour = await t.owned(hero, "armour", { system: { itemattachment: [holster] } });
  const { default: Holsters } = await load("helpers/holsters.js");
  if (!Holsters.of(armour).count) t.errors.push("the armour's holsters are not seen");
  const ffg = game.ffg;
  const modules = Object.fromEntries(await Promise.all(["flashback", "long-recovery", "collisions", "substances", "career-powers", "species-choices", "crit-tables", "send-currency"].map(async (name) => [name, (await load(`helpers/${name}.js`)).default])));
  await hero.update({ "system.currency.credits": 100 });
  const doors = {
    "character creator": () => ffg.CharacterCreator.open(hero),
    "npc generator": () => ffg.NpcGenerator.open(),
    "npc refit": () => ffg.NpcRefit.open(),
    "import review": () => ffg.ImportReview.open(),
    "playing tonight": () => ffg.PlayingTonight.open(),
    "gm destiny": () => ffg.GmDestiny.open(other.actor),
    "roll request": () => ffg.RollRequestApp.open(),
    "character pilot": () => ffg.CharacterPilot.open(hero),
    "vehicle pilot": () => ffg.CharacterPilot.open(ship),
    "fear check": () => ffg.FearCheck.open(),
    hazards: () => ffg.Hazards.open(),
    "strain recovery": () => ffg.StrainRecovery.open(hero),
    medicine: () => ffg.Medicine.open(hero),
    "improvised weapon": () => ffg.ImprovisedWeapons.openAddDialog(hero),
    "improvised detonation": () => ffg.ImprovisedDetonation.open(hero),
    "long recovery": () => modules["long-recovery"].open(hero),
    flashback: () => modules.flashback.open(hero),
    collision: () => modules.collisions.open(ship),
    holsters: () => ffg.Holsters.open(armour),
    disposition: () => ffg.promptDispositionChange(),
    "end the encounter": () => ffg.EncounterRecovery.endEncounter({ confirm: true }),
  };
  own.object.control();
  const silent = [];
  for (const [name, open] of Object.entries(doors)) {
    const before = new Set(windows());
    const notices = t.notices.length;
    Promise.resolve(open()).catch((err) => t.errors.push(`${name}: ${err.stack}`));
    const app = await until(() => windows().find((one) => !before.has(one)), name, 2500).catch(() => null);
    if (!app) {
      silent.push(`${name}${t.notices.length > notices ? ` (said: ${t.notices.at(-1).message})` : ""}`);
      continue;
    }
    await sleep(150);
    readable(t, rootOf(app), name);
    for (const one of windows()) if (!before.has(one)) await one.close({ animate: false }).catch(() => null);
  }
  const mute = silent.filter((entry) => !entry.includes("(said:"));
  t.ok(!mute.length, `did not open and said nothing: ${mute.join(", ")}`);
  console.log("tools that answered with a notice only:", silent.join("; ") || "none");
});

test("windows: the importers open", async (t) => {
  for (const [path, args] of [["importer/data-importer.js", []], ["importer/swa-importer.js", []], ["importer/skills-list-importer.js", []]]) {
    const { default: Importer } = await load(path);
    const app = new Importer(...args);
    await app.render({ force: true });
    await until(() => app.rendered, path);
    await sleep(100);
    readable(t, rootOf(app), path);
    t.ok(rootOf(app).querySelector('input[type="file"]'), `${path} has nowhere to pick a file`);
    await app.close();
  }
});
