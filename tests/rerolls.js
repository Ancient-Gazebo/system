/** Rerolling a check that applies its own result: what it did is taken back, and the new roll's result applied. */
import { sleep, test, until } from "./harness.js";
import { HERO, card, duel, roll, rootOf, windows } from "./play.js";

const load = (path) => import(`../modules/${path}`);
const NO_DICE = { ability: 0, proficiency: 0, difficulty: 0, challenge: 0, boost: 0, setback: 0, force: 0, success: 0, failure: 0, advantage: 0, threat: 0, triumph: 0, despair: 0 };
/** Two Ability and one Difficulty die: four successes and a threat with GOOD, nothing at all with BLANK. */
const POOL = { ...NO_DICE, ability: 2, difficulty: 1 };
const BLANK = 0.999;
const GOOD = 0.5625;

/** Every die shows the face at this place while `work` runs. */
async function faces(value, work) {
  const random = CONFIG.Dice.randomUniform;
  CONFIG.Dice.randomUniform = () => value;
  try {
    return await work();
  } finally {
    CONFIG.Dice.randomUniform = random;
  }
}

const check = (t, value, open, pool = POOL) => faces(value, () => roll(t, open, { pool }));

/** The chat menu's plain Reroll. */
async function reroll(message, value) {
  const options = [];
  Hooks.callAll("getChatMessageContextOptions", ui.chat, options);
  const entry = options.find((option) => option.label === game.i18n.localize("SWFFG.ChatReroll"));
  const li = document.createElement("li");
  li.dataset.messageId = message.id;
  const before = new Set(game.messages.keys());
  await faces(value, () => entry.onClick(new Event("click"), li));
  await sleep(150);
  return game.messages.find((one) => !before.has(one.id) && one.rolls?.[0]?.hasFFG);
}

const wounds = (actor) => actor.system.stats.wounds.value;
const strain = (actor) => actor.system.stats.strain.value;
const marked = (actor, tool) => [...actor.effects].filter((effect) => String(effect.flags?.starwarsffg?.tool ?? "").toLowerCase().includes(tool)).length;
const outcome = (message) => message.flags.starwarsffg.outcome;
/** Answer the window that is open with its first button. */
async function accept(what) {
  const dialog = await until(() => windows().find((app) => app.constructor.name.includes("Dialog") && app.id !== "roll-builder"), what);
  (rootOf(dialog).querySelector("button[autofocus]") ?? rootOf(dialog).querySelector("footer button")).click();
}

test("reroll: a fear check's penalties go and come with the new result", async (t) => {
  const hero = await t.actor("character", HERO);
  const first = await check(t, BLANK, () => game.ffg.FearCheck.openRoll({ actorUuid: hero.uuid, skill: "Discipline", difficulty: 2, fear: { level: 2, label: "Test" } }));
  t.equal(marked(hero, "fear"), 1, "afraid after a failure");
  t.equal(strain(hero), 4, "strain");
  const second = await reroll(first, GOOD);
  t.equal(marked(hero, "fear"), 0, "afraid after a success");
  t.equal(strain(hero), 5, "strain after a threat");
  t.ok(outcome(game.messages.get(first.id)).replacedBy === second.id, "the old card is not marked replaced");
  const third = await reroll(second, BLANK);
  t.equal([marked(hero, "fear"), strain(hero)], [1, 4], "afraid and strain after the third roll");
  // the first card rerolled again: the last result still is the one that goes
  await reroll(first, GOOD);
  t.equal([marked(hero, "fear"), strain(hero)], [0, 5], "afraid and strain after rerolling the oldest card");
  await card(t, game.messages.get(third.id));
});

test("reroll: a fall is landed again, and later wounds are kept", async (t) => {
  const { enemy } = await duel(t, "nemesis", { system: { stats: { wounds: { value: 0, max: 30 }, strain: { value: 0, max: 30 }, soak: { value: 2 } } } });
  t.ok(enemy.isToken, "the target should be an unlinked token");
  const first = await check(t, BLANK, () => game.ffg.Hazards.openRoll({ actorUuid: enemy.uuid, skill: "Athletics", difficulty: 2, label: "Fall", hazard: { kind: "falling", band: "short" } }));
  const [hurt, tired] = [wounds(enemy), strain(enemy)];
  t.ok(hurt > 4, `a short fall did ${hurt} wounds`);
  await enemy.update({ "system.stats.wounds.value": hurt + 3 });
  await reroll(first, GOOD);
  t.equal([wounds(enemy), strain(enemy)], [hurt - 4 + 3, tired], "wounds and strain after four successes");
  const undone = game.messages.filter((message) => message.flags?.starwarsffg?.outcomeUndone);
  t.equal(undone.length, 1, "result cards greyed out");
  const html = await card(t, undone[0]);
  t.ok(html.querySelector(".ffg-outcome-undone .replaced"), "a result taken back does not say so");
});

test("reroll: strain recovery and Medicine heal by the new result", async (t) => {
  const hero = await t.actor("character", HERO);
  const patient = await t.actor("character", { name: "Patient", system: { stats: { wounds: { value: 9, max: 12 }, strain: { value: 6, max: 12 } } } });
  const rest = await check(t, GOOD, () => game.ffg.StrainRecovery.roll(hero, "Cool"));
  t.equal(strain(hero), 0, "strain after four successes");
  const again = await reroll(rest, BLANK);
  t.equal(strain(hero), 4, "strain after no success");
  await reroll(again, GOOD);
  t.equal(strain(hero), 0, "strain after four successes again");

  const treated = await check(t, BLANK, () => game.ffg.Medicine.roll(hero, { patientUuid: patient.uuid, mode: "wounds" }));
  t.equal(wounds(patient), 9, "wounds after a failure");
  const better = await reroll(treated, GOOD);
  t.equal(wounds(patient), 5, "wounds after four successes");
  await reroll(better, BLANK);
  t.equal(wounds(patient), 9, "wounds after the healing was taken back");
});

test("reroll: a healed Critical Injury comes back with its effects", async (t) => {
  const { default: LongRecovery } = await load("helpers/long-recovery.js");
  const hero = await t.actor("character", HERO);
  const crit = await t.owned(hero, "criticalinjury", { name: "Compromised", system: { severity: 2, min: 86, max: 90 } });
  await sleep(300);
  const effects = () => [...hero.allApplicableEffects()].filter((effect) => effect.flags?.starwarsffg?.critSource === crit.id || effect.parent?.id === crit.id).length;
  const had = effects();
  const first = await check(t, GOOD, () => LongRecovery._check(hero, crit, { kind: "tank" }));
  t.ok(!hero.items.has(crit.id), "the injury was not healed");
  const cards = game.messages.size;
  const second = await reroll(first, BLANK);
  t.ok(hero.items.has(crit.id), "the injury did not come back");
  t.equal(effects(), had, "effects of the injury");
  t.equal(game.messages.size, cards + 2, "cards posted by the reroll (the check and its result)");
  await reroll(second, GOOD);
  t.ok(!hero.items.has(crit.id), "the injury was not healed again");
  const treated = await t.owned(hero, "criticalinjury", { name: "Slightly Dazed", system: { severity: 2, min: 41, max: 45 } });
  const medicine = await check(t, BLANK, () => game.ffg.Medicine.roll(hero, { patientUuid: hero.uuid, mode: "crit", critId: treated.id }));
  await reroll(medicine, GOOD);
  t.ok(!hero.items.has(treated.id), "Medicine did not heal the injury");
});

test("reroll: a repair, a shut-down item and an added hard point", async (t) => {
  const { default: ItemDamage } = await load("helpers/item-damage.js");
  const { default: CurrencyManager } = await load("helpers/currency.js");
  const hero = await t.actor("character", HERO);
  await CurrencyManager.add(hero, 1000);
  const weapon = await t.owned(hero, "weapon", { name: "Broken Blaster", system: { price: { value: 400 }, status: "Moderate", skill: { value: "Ranged: Light" }, damage: { value: 6 }, equippable: { equipped: true }, hardpoints: { value: 2 } } });
  const money = CurrencyManager.getBalance(hero);
  let told = null;
  const first = await check(t, GOOD, () => ItemDamage.repairCheck(weapon, hero, { onDone: (result) => (told = result.success) }));
  t.equal(told, true, "what the caller was told");
  t.equal(ItemDamage.step(weapon), "None", "damage after the repair");
  const paid = money - CurrencyManager.getBalance(hero);
  t.ok(paid > 0, "the parts were not paid");
  await reroll(first, BLANK);
  t.equal(ItemDamage.step(weapon), "Moderate", "damage after the failed reroll");
  t.equal(CurrencyManager.getBalance(hero), money, "money after the failed reroll");

  const { default: Ion } = await load("helpers/ion.js");
  const ion = await check(t, BLANK, () => Ion.openRoll({ actorUuid: hero.uuid, ion: { itemId: weapon.id, itemName: weapon.name } }));
  t.ok(weapon.flags.starwarsffg.ionDisabled, "the item still works");
  const saved = await reroll(ion, GOOD);
  t.ok(!weapon.flags.starwarsffg.ionDisabled, "the item is still shut down");
  t.equal(Ion.state(hero).steps, 1, "steps of difficulty");
  await reroll(saved, BLANK);
  t.ok(weapon.flags.starwarsffg.ionDisabled, "the item works after the failed reroll");
  t.equal(Ion.state(hero).steps, 0, "steps after the failed reroll");

  const { default: Ingenuity } = await load("helpers/ingenuity.js");
  await t.owned(hero, "ability", { name: "Ingenuity" });
  if (Ingenuity.canImprove(hero, weapon)) {
    const points = weapon.system.hardpoints.value;
    const added = await check(t, GOOD, () => Ingenuity.check(hero, weapon));
    t.equal(weapon.system.hardpoints.value, points + 1, "hard points");
    await reroll(added, BLANK);
    t.equal([weapon.system.hardpoints.value, Ingenuity.state(weapon).count], [points, 0], "hard points after the failed reroll");
  }
});

test("reroll: poison lands by the new result", async (t) => {
  const { default: Substances } = await load("helpers/substances.js");
  const { POISONS } = await load("config/ffg-substances.js");
  const hero = await t.actor("character", HERO);
  const spec = Object.values(POISONS).find((entry) => entry.wounds);
  const poison = { name: "Test Poison", doses: 1, spec };
  const first = await check(t, BLANK, () => Substances.openRoll({ actorUuid: hero.uuid, skill: "Resilience", difficulty: 2, hazard: { kind: "poison", poison } }));
  const [hurt, tired] = [wounds(hero), strain(hero)];
  const second = await reroll(first, GOOD);
  t.ok(wounds(hero) < hurt || strain(hero) < tired || hurt === 0, `poison stayed after a success: ${hurt} wounds, ${tired} strain`);
  t.equal(wounds(hero), 0, "wounds after a success");
  await reroll(second, BLANK);
  t.equal([wounds(hero), strain(hero)], [hurt, tired], "wounds and strain after failing again");
});

test("reroll: vehicle and crew actions", async (t) => {
  const { default: VehiclePilot } = await load("apps/vehicle-pilot.js");
  const { default: CrewActions } = await load("helpers/crew-actions.js");
  const crew = await t.actor("character", { ...HERO, name: "Mechanic" });
  const ship = await t.actor("vehicle", { system: { stats: { hullTrauma: { value: 9, max: 20 }, systemStrain: { value: 7, max: 15 }, silhouette: { value: 3 }, speed: { value: 3, max: 4 } } } });
  await ship.setFlag("starwarsffg", "crew", [{ actor_id: crew.id, actor_name: crew.name, role: "Pilot", link: true }]);
  const start = async () => {
    const done = VehiclePilot.damageControl(ship);
    await accept("the damage control window");
    return done;
  };
  const first = await check(t, GOOD, start);
  const system = () => ship.system.stats.systemStrain.value;
  t.equal(system(), 3, "system strain after four successes");
  const second = await reroll(first, BLANK);
  t.equal(system(), 7, "system strain after a failure");
  await reroll(second, GOOD);
  t.equal(system(), 3, "system strain after four successes again");

  const plot = await check(t, GOOD, async () => {
    CrewActions.onAction("vehicle-crew-plot", {}, ship, VehiclePilot);
    await accept("which skill plots the course");
  });
  t.equal(marked(ship, "talent-crew"), 1, "marker of the plotted course");
  await reroll(plot, BLANK);
  t.equal(marked(ship, "talent-crew"), 0, "marker after a failure");
});

test("reroll: a Force duel's round is settled again", async (t) => {
  const { default: ForceDuel } = await load("apps/force-duel.js");
  if (!ForceDuel.enabled) return;
  const actors = [await t.actor("character", { ...HERO, name: "One" }), await t.actor("character", { ...HERO, name: "Two" })];
  const state = { round: 1, difficulty: 2, lastWinner: null, over: false, winner: null, log: [], duelists: actors.map((actor) => ({ uuid: actor.uuid, name: actor.name, power: "Test", skill: "Discipline", rolled: null, withdrawn: false, switched: false })) };
  const message = await ChatMessage.create({ content: ForceDuel.cardHTML(state), flags: { starwarsffg: { forceDuel: state } } });
  const duelOf = () => Object.values(message.flags.starwarsffg).find((flag) => flag?.duelists);
  const first = await check(t, GOOD, () => ForceDuel.roll(message, 0));
  await reroll(first, BLANK);
  t.equal(duelOf().duelists[0].rolled?.success, 0, "successes of the open round");
  const second = await check(t, GOOD, () => ForceDuel.roll(message, 1));
  t.equal([duelOf().round, strain(actors[0]), strain(actors[1])], [2, 8, 4], "round and strain");
  const better = await reroll(second, BLANK);
  t.equal([duelOf().round, strain(actors[0]), strain(actors[1])], [2, 4, 4], "round and strain after the reroll");
  await check(t, GOOD, () => ForceDuel.roll(message, 0));
  await reroll(better, GOOD);
  t.equal([duelOf().round, strain(actors[0])], [2, 4], "a round that was left behind");
  await card(t, message);
});

test("reroll: a talent's Apply button is taken back and offered again", async (t) => {
  const { default: TalentActions } = await load("helpers/talent-actions.js");
  const hero = await t.actor("character", HERO);
  await t.owned(hero, "talent", { name: "Do No Harm" });
  const first = await check(t, GOOD, () => game.ffg.CharacterPilot.runTalent(hero, "doNoHarm"));
  await TalentActions._onCardButton(first, "apply");
  await sleep(100);
  t.equal(marked(hero, "harm"), 1, "marker");
  const second = await reroll(first, GOOD);
  t.equal(marked(hero, "harm"), 0, "marker after the reroll");
  t.ok(!TalentActions._cardAction(game.messages.get(first.id)), "the old card still offers Apply");
  t.ok(TalentActions._cardAction(second), "the new card does not offer Apply");
  await TalentActions._onCardButton(second, "apply");
  await sleep(100);
  t.equal(marked(hero, "harm"), 1, "marker from the new card");
});

test("reroll: Raise the Stakes and a marker for a miss follow the new result", async (t) => {
  const { default: CheckOutcome } = await load("dice/check-outcome.js");
  const { hero, enemy, weapon, other } = await duel(t);
  await t.owned(enemy, "talent", { name: "Tactical Dodge" });
  const shot = await check(t, BLANK, () => game.ffg.DiceHelpers.rollItem(weapon.id, hero.id));
  await CheckOutcome.settle(shot, "attackTalents", { attackerUuid: hero.uuid, extras: { dodges: [{ actorUuid: enemy.uuid, name: enemy.name, count: 2 }], targets: [other.uuid] } });
  t.equal(marked(enemy, "dodge"), 1, "Tactical Dodge after a miss");
  const hit = await reroll(shot, GOOD);
  t.equal(marked(enemy, "dodge"), 0, "Tactical Dodge after a hit");
  await CheckOutcome.settle(hit, "talentOptions", { chosen: [{ key: "raiseTheStakes", after: "raiseTheStakes", improved: false, data: null, actorUuid: hero.uuid }] });
  const kinds = outcome(hit).parts.map((part) => part.type);
  t.ok(kinds.includes("talentOptions") && kinds.includes("attackTalents"), `parts on the card: ${kinds}`);
  const last = await reroll(hit, GOOD);
  t.equal(last.rolls[0].ffg.success, hit.rolls[0].ffg.success, "successes");
});

test("reroll: a module's check follows the new result, and its cost is paid once", async (t) => {
  const { CheckOutcome, DiceHelpers } = game.ffg;
  let paid = 0;
  CheckOutcome.define("test.module", async ({ actorUuid }, ctx) => {
    const actor = await fromUuid(actorUuid);
    // a cost within a cost: what follows the inner one is still not part of the result
    await ctx.once("cost", async () => {
      paid += 1;
      await ctx.once("inner", () => 1);
      await actor.update({ "system.stats.strain.value": actor.system.stats.strain.value + 2 });
    });
    if (ctx.ffg.success > 0) await actor.update({ "system.stats.wounds.value": 5 });
  });
  const hero = await t.actor("character", HERO);
  const { dicePool } = await DiceHelpers.assemblePool({ actorData: hero.system, baseSkillKey: "Discipline", baseDifficulty: 2 });
  const sheetData = await hero.sheet.getData();
  const first = await check(t, GOOD, () => DiceHelpers.displayRollDialog(sheetData, dicePool, "Test", "Discipline", { name: "Test", type: "skill" }, "Test", undefined, { outcome: { type: "test.module", data: { actorUuid: hero.uuid } } }));
  t.equal([wounds(hero), strain(hero)], [5, 6], "wounds and strain after a success");
  const second = await reroll(first, BLANK);
  t.equal([wounds(hero), strain(hero), paid], [0, 6, 1], "wounds, strain and payments after a failure");
  t.equal(second.flags.starwarsffg.rerollOf, first.id, "the card the reroll names");
});

test("reroll: a Destiny Reroll applies its own result too", async (t) => {
  const { default: DestinyReroll } = await load("helpers/destiny-reroll.js");
  const kept = ["dPoolLight", "dPoolDark"].map((key) => [key, game.settings.get("starwarsffg", key)]);
  try {
    for (const [key] of kept) await game.settings.set("starwarsffg", key, 2);
    const hero = await t.actor("character", HERO);
    const first = await check(t, BLANK, () => game.ffg.StrainRecovery.roll(hero, "Cool"));
    t.equal(strain(hero), 4, "strain after no success");
    await faces(GOOD, () => DestinyReroll.process({ messageId: first.id, userId: game.user.id }));
    await until(() => strain(hero) === 0, "the reroll's recovery");
    t.ok(game.messages.some((message) => message.flags.starwarsffg?.rerollOf === first.id), "the Destiny Reroll's card does not name the card it replaces");
    await sleep(200);
  } finally {
    for (const [key, value] of kept) await game.settings.set("starwarsffg", key, value);
  }
});

/** Change a card's net symbols where they stand, as a Bond Invocation does. */
async function rewrite(message, symbols) {
  const rolls = message._source.rolls.map((source) => {
    const data = typeof source === "string" ? JSON.parse(source) : foundry.utils.deepClone(source);
    if (data.hasFFG) Object.assign(data.ffg, symbols);
    return JSON.stringify(data);
  });
  await message.update({ rolls });
}

test("changed result: poison follows the symbols added to its card, and so does a later reroll", async (t) => {
  const { default: Substances } = await load("helpers/substances.js");
  const hero = await t.actor("character", HERO);
  const poison = { name: "Test Poison", doses: 1, spec: { difficulty: [2, 2], wounds: 4 } };
  const before = wounds(hero);
  const first = await check(t, BLANK, () => Substances.openRoll({ actorUuid: hero.uuid, skill: "Resilience", difficulty: 2, hazard: { kind: "poison", poison } }));
  t.equal(wounds(hero), before + 4, "wounds after a failure");
  const reports = () => game.messages.filter((message) => message.flags?.starwarsffg?.outcomeUndone === "changed").length;
  const said = reports();
  await rewrite(first, { success: 2, failure: 0 });
  await until(() => wounds(hero) === before, "the poison to be resisted after all");
  await until(() => reports() - said === 1, "the old report to be greyed out");
  const settled = (success) => until(() => outcome(first).parts.find((part) => part.symbols)?.symbols.success === success, "the new result to be written down");
  await settled(2);
  t.ok(!outcome(first).undone, "the card itself was marked undone");
  // the same symbols again change nothing
  const cards = game.messages.size;
  await rewrite(first, { success: 2, failure: 0 });
  await sleep(200);
  t.equal(game.messages.size, cards, "cards after an update that changed no symbol");
  await rewrite(first, { success: 0, failure: 1 });
  await until(() => wounds(hero) === before + 4, "the poison to land again");
  await settled(0);
  await reroll(first, GOOD);
  t.equal(wounds(hero), before, "wounds after a reroll");
  await rewrite(first, { success: 0, failure: 3 });
  await sleep(200);
  t.equal(wounds(hero), before, "a card that was rerolled counts no more");
});

test("changed result: strain recovery gives more with a success added", async (t) => {
  const { default: StrainRecovery } = await load("helpers/strain-recovery.js");
  const hero = await t.actor("character", HERO);
  await hero.update({ "system.stats.strain.value": 9 });
  const first = await check(t, GOOD, () => StrainRecovery.roll(hero, "Cool"));
  const left = strain(hero);
  const ffg = first.rolls[0].ffg;
  await rewrite(first, { success: ffg.success + 1 });
  await until(() => strain(hero) === left - 1, "one more strain to go");
});

test("changed result: what the GM did for a talent's part of a check stays", async (t) => {
  const { default: CheckOutcome } = await load("dice/check-outcome.js");
  const hero = await t.actor("character", HERO);
  const change = (path, delta) => hero.update({ [path]: foundry.utils.getProperty(hero, path) + delta });
  // as gm-bridge.js forwards a player's changes: written down from another client, by the part they belong to
  CheckOutcome.define("testMain", ({ actorUuid }, { message, ffg }) => CheckOutcome.extend(message.id, () => ffg.success && change("system.stats.wounds.value", 2), CheckOutcome.recordingPart({ uuid: actorUuid })));
  CheckOutcome.define("testTalent", (_data, { message }) => CheckOutcome.extend(message.id, () => change("system.stats.strain.value", 1), "testTalent"));
  const [hurt, tired] = [wounds(hero), strain(hero)];
  const { DiceHelpers } = game.ffg;
  const { dicePool } = await DiceHelpers.assemblePool({ actorData: hero.system, baseSkillKey: "Discipline", baseDifficulty: 2 });
  const sheetData = await hero.sheet.getData();
  const first = await check(t, GOOD, () => DiceHelpers.displayRollDialog(sheetData, dicePool, "Test", "Discipline", { name: "Test", type: "skill" }, "Test", undefined, { outcome: { type: "testMain", data: { actorUuid: hero.uuid } } }));
  await CheckOutcome.settle(first, "testTalent", { actorUuid: hero.uuid });
  t.equal([wounds(hero), strain(hero)], [hurt + 2, tired + 1], "after the check");
  await rewrite(first, { success: 0, failure: 1 });
  await until(() => wounds(hero) === hurt, "the check's own wounds to be taken back");
  t.equal(strain(hero), tired + 1, "the talent's strain");
});

test("changed result: a talent check's Apply is taken back and offered again", async (t) => {
  const { default: TalentActions } = await load("helpers/talent-actions.js");
  const hero = await t.actor("character", HERO);
  const first = await check(t, GOOD, async () => {
    const { dicePool } = await game.ffg.DiceHelpers.assemblePool({ actorData: hero.system, baseSkillKey: "Medicine", baseDifficulty: 2 });
    return game.ffg.DiceHelpers.displayRollDialog(await hero.sheet.getData(), dicePool, "Test", "Medicine", { name: "Test", type: "skill" }, "Test");
  });
  await first.update({ "flags.starwarsffg.talentAction": { key: "doNoHarm", talent: "Do No Harm", actorUuid: hero.uuid } });
  const marks = () => hero.effects.filter((effect) => effect.flags?.starwarsffg?.tool).length;
  const due = () => Boolean(TalentActions._cardAction(first));
  t.ok(due(), "no Apply button to start with");
  await TalentActions._onCardButton(first, "apply");
  t.equal([marks(), due()], [1, false], "marker and button after Apply");
  await rewrite(first, { success: 0, failure: 1 });
  await until(() => marks() === 0, "the marker to be taken back");
  t.equal(due(), false, "the button on a failure");
  await rewrite(first, { success: 2, failure: 0 });
  await until(due, "the button to be offered again");
  await TalentActions._onCardButton(first, "apply");
  t.equal([marks(), due()], [1, false], "marker and button after applying again");
});
