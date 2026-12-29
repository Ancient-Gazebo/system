/** The larger tools from start to end: the tours, the NPC Generator, the Character Creator and the Critical Roller. */
import { sleep, test, until } from "./harness.js";

const load = (path) => import(`../modules/${path}`);
const rootOf = (app) => (app.element?.jquery ? app.element[0] : app.element);
const RAW = /\[object Object\]|\bundefined\b|\bNaN\b|\bSWFFG\.\w[\w.]*/;

function readable(t, root, what) {
  const found = root.innerText.match(new RegExp(`.{0,30}(?:${RAW.source}).{0,30}`));
  t.ok(!found, `${what} shows a raw value: ${found?.[0]}`);
}

for (const id of ["character", "edit-mode"]) {
  test(`tours: ${id} points at something in every step`, async (t) => {
    const tour = game.tours.get(`starwarsffg.${id}`);
    await tour.reset();
    await tour.start();
    try {
      for (let index = 0; index < tour.steps.length; index++) {
        const step = tour.steps[index];
        await until(() => tour.currentStep?.id === step.id, `step ${step.id}`, 8000);
        await sleep(150);
        t.ok(!step.selector || document.querySelector(step.selector), `step ${step.id}: nothing matches ${step.selector}`);
        if (id === "edit-mode" && step.id === "welcome") t.equal(tour.tempActor.system.characteristics.Brawn.value - tour.tempActor._source.system.characteristics.Brawn.value, 3, "the example effect");
        const actor = tour.tempActor;
        await tour.next();
        if (index === tour.steps.length - 1) await until(() => !game.actors.has(actor.id), "the tutorial character to go");
      }
    } finally {
      if (foundry.nue.Tour.activeTour) tour.exit();
      await tour.reset();
      await sleep(200);
    }
  });
}

for (const type of ["rival", "nemesis", "minion"]) {
  test(`npc generator: a rolled ${type} is made as shown`, async (t) => {
    const { default: NpcGenerator } = await load("apps/npc-generator.js");
    await t.item("weapon", { name: "Sweep Rifle", system: { damage: { value: 9 }, crit: { value: 3 }, range: { value: "Long" }, skill: { value: "Ranged: Heavy" } } });
    await t.item("armour", { name: "Sweep Vest", system: { soak: { value: 1 }, defence: { value: 1 } } });
    NpcGenerator._savedState = null;
    const app = NpcGenerator.open();
    await until(() => app.rendered && app._rows && !app._loading, "the generator", 10000);
    const root = rootOf(app);
    const press = async (selector) => {
      const button = root.querySelector(selector);
      t.ok(button, `no ${selector}`);
      button.click();
      await sleep(80);
    };
    await press(`[data-npc="type"][data-type="${type}"]`);
    if (!root.querySelector('[data-npc="roll-all"]')) await press('[data-npc="random-toggle"]');
    for (let i = 0; i < 6; i++) await press('[data-npc="roll-all"]');
    readable(t, root, "the generator");
    for (const tab of root.querySelectorAll('[data-npc="tab"]')) await press(`[data-npc="tab"][data-tab="${tab.dataset.tab}"]`);
    await press('[data-npc="tab"][data-tab="weapon"]');
    await press('[data-npc="add"]');
    readable(t, root, "the generator");
    const known = new Set(game.actors.keys());
    const { characteristics } = app._state;
    const wounds = app._total("wounds"); // with the talents it rolled, as the window says
    await press('[data-npc="create"]');
    const actor = t.track(await until(() => game.actors.find((entry) => !known.has(entry.id)), "the NPC", 8000));
    await sleep(500);
    const stored = actor._source.system.characteristics; // without its gear's: a rolled Personal Exosuit adds a Brawn
    t.equal([actor.type, stored.Brawn.value, stored.Cunning.value], [type, characteristics.Brawn, characteristics.Cunning], "type, Brawn, Cunning");
    t.ok(actor.items.some((item) => item.type === "weapon"), "it has no weapon");
    if (type !== "minion") t.equal(actor.system.stats.wounds.max, wounds, "wounds");
    NpcGenerator._savedState = null;
  });
}

test("character creator: from a name to a finished character", async (t) => {
  const { default: CharacterCreator } = await load("apps/character-creator.js");
  if (!CharacterCreator.enabled) return;
  const listed = (names) => Object.fromEntries(names.map((name, index) => [`careerSkill${index}`, name]));
  const characteristics = { Brawn: 2, Agility: 3, Intellect: 2, Cunning: 2, Willpower: 1, Presence: 2 };
  const attributes = Object.fromEntries([...Object.entries(characteristics), ["Wounds", 10], ["Strain", 10]].map(([mod, value]) => [mod, { mod, value, modtype: mod in characteristics ? "Characteristic" : "Stat", exclude: true }]));
  const species = await t.item("species", { name: "Sweepling", system: { startingXP: 100, attributes } });
  const career = await t.item("career", { name: "Sweeper", system: { careerSkills: listed(["Athletics", "Charm", "Cool", "Discipline", "Perception", "Stealth", "Survival", "Vigilance"]) } });
  const specialization = await t.item("specialization", { name: "Broom", system: { careerSkills: listed(["Athletics", "Cool", "Medicine", "Streetwise"]) } });
  const gear = await t.item("gear", { name: "Dustpan", system: { price: { value: 25 }, rarity: { value: 1 } } });
  CharacterCreator._library = null;
  const known = new Set(game.actors.keys());
  const app = await CharacterCreator.create();
  const actor = t.track(game.actors.find((entry) => !known.has(entry.id)));
  await until(() => app.rendered && rootOf(app).querySelector('[data-do="step"]'), "the creator", 10000);
  const settled = async () => {
    await until(() => !app._busy, "the creator", 8000);
    await sleep(200);
  };
  const act = async (action, data = {}) => {
    app._onAction(action, data);
    await settled();
  };
  for (const step of app._steps) {
    await act("step", { step });
    readable(t, rootOf(app), `step ${step}`);
  }
  await act("species", { uuid: species.uuid });
  await act("career", { uuid: career.uuid });
  await act("specialization", { uuid: specialization.uuid });
  t.equal(["species", "career", "specialization"].map((type) => actor.items.filter((item) => item.type === type).length), [1, 1, 1], "species, career, specialization");
  t.ok(actor.system.skills.Medicine.careerskill && actor.system.skills.Charm.careerskill, "the career skills are not marked");
  await act("rank", { list: "careerRanks", skill: "Charm" });
  t.equal(actor.system.skills.Charm.rank, 1, "the free rank");
  const xp = actor.system.experience.available;
  await act("buy-characteristic", { key: "Brawn" });
  t.ok(actor.system.experience.available < xp, `no XP was spent (${xp})`);
  await act("refund", { path: "system.characteristics.Brawn.value" });
  await act("money");
  const { default: CurrencyManager } = await load("helpers/currency.js");
  const money = CurrencyManager.getBalance(actor);
  await act("step", { step: "gear" });
  await act("buy", { uuid: gear.uuid });
  t.equal([money - CurrencyManager.getBalance(actor), actor.items.filter((item) => item.name === "Dustpan").length], [25, 1], "the price and the gear");
  await act("give-back", { id: actor.items.getName("Dustpan").id });
  t.equal([CurrencyManager.getBalance(actor), actor.items.getName("Dustpan") ?? null], [money, null], "given back");
  for (const step of app._steps) {
    await act("step", { step });
    readable(t, rootOf(app), `step ${step} of a filled in character`);
  }
  await app.close();
  CharacterCreator._library = null;
});

test("critical roller: a rolled critical is put on the character", async (t) => {
  const { ApplyCrit } = await load("helpers/apply-crit.js");
  // the first time, the GM is asked to make the critical tables
  const asked = setInterval(() => {
    for (const app of foundry.applications.instances.values()) {
      if (app.rendered && app.title === game.i18n.localize("SWFFG.CritSetup.PromptTitle")) app.element.querySelector('button[data-action="yes"]')?.click();
    }
  }, 100);
  const actor = await t.actor("character");
  try {
    await ApplyCrit.openRoller(actor, { viciousRanks: 2 });
    const app = await until(() => { const open = foundry.applications.instances.get("ffg-critical-roller"); return open?.rendered && open; }, "the roller");
    readable(t, rootOf(app), "the roller");
    t.ok(app.form.matches(".ffg-critical-roller-form"), "the roller's layout class is missing");
    t.equal(rootOf(app).querySelector('[name="mod-other"]').value, "20", "Vicious 2");
    const before = game.messages.size;
    rootOf(app).querySelector(".crit-roll-button").click();
    await until(() => game.messages.size > before && actor.items.some((item) => item.type === "criticalinjury"), "the critical");
    await until(() => !app.rendered, "the roller to close");
    t.ok(!RAW.test(game.messages.contents.at(-1).content), "the card shows a raw value");
  } finally {
    clearInterval(asked);
  }
});
