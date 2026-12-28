/** Everything opens: each document type, sheet, settings menu and tool, with nothing in the console. */
import { sleep, test, until } from "./harness.js";

const ACTORS = ["character", "minion", "rival", "nemesis", "vehicle", "homestead"];
const PERSONAL = ["ability", "armour", "career", "criticalinjury", "forcepower", "gear", "itemattachment", "talent", "signatureability", "specialization", "species", "weapon", "background", "obligation", "motivation"];
const VEHICLE = ["criticaldamage", "shipattachment", "shipweapon", "weapon", "gear", "armour"];
const ITEMS = [...new Set([...PERSONAL, ...VEHICLE, "itemmodifier", "homesteadupgrade"])];

/** Render a sheet and press each of its tabs. */
async function openEverything(t, document) {
  const sheet = document.sheet;
  await sheet.render(true);
  await until(() => sheet.rendered, `${document.type} sheet`);
  await sleep(60);
  const root = sheet.element?.jquery ? sheet.element[0] : sheet.element;
  t.ok(root?.isConnected, `the ${document.type} sheet is not on the page`);
  for (const tab of root.querySelectorAll("nav [data-tab], .tabs [data-tab]")) {
    tab.click();
    await sleep(5);
  }
  t.ok(!/\[object Object\]|undefined|\bNaN\b/.test(root.innerText), `the ${document.type} sheet shows a raw value: ${root.innerText.match(/.{0,30}(\[object Object\]|undefined|\bNaN\b).{0,30}/)?.[0]}`);
  const missing = root.innerText.match(/\b(SWFFG|TYPES)\.[\w.]+/);
  t.ok(!missing, `the ${document.type} sheet shows an untranslated key: ${missing?.[0]}`);
  return { sheet, root };
}

for (const type of ACTORS) {
  test(`sheet: an empty ${type} opens`, async (t) => {
    await openEverything(t, await t.actor(type));
  });
  test(`sheet: a ${type} with items opens, and again after a change`, async (t) => {
    const actor = await t.actor(type);
    const types = type === "vehicle" ? VEHICLE : type === "homestead" ? ["homesteadupgrade", "gear"] : PERSONAL.filter((one) => type === "character" || !["career", "specialization", "species", "background", "obligation", "motivation"].includes(one));
    // a type this actor may not have is refused with a notice
    for (const one of types) await t.owned(actor, one);
    const { sheet } = await openEverything(t, actor);
    await actor.update({ name: "Renamed" });
    await sheet.render(true);
    await sleep(60);
    t.equal(actor.name, "Renamed", "name");
  });
}

for (const type of ITEMS) {
  test(`sheet: an unowned ${type} opens and saves`, async (t) => {
    const item = await t.item(type);
    const { sheet, root } = await openEverything(t, item);
    const name = root.querySelector('input[name="name"]');
    if (!name) return;
    name.value = "Edited";
    name.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => item.name === "Edited", `${type} to save its name`);
    await sheet.close();
  });
}

test("settings: every menu opens", async (t) => {
  for (const [key, menu] of game.settings.menus) {
    if (!key.startsWith("starwarsffg.")) continue;
    if (key === "starwarsffg.resetActionHud") continue; // only there with Stylish Action HUD, and does its work without a window
    const app = new menu.type();
    await app.render({ force: true });
    await until(() => app.rendered, key);
    const text = (app.element?.jquery ? app.element[0] : app.element).innerText;
    t.ok(!/\[object Object\]|\bundefined\b|\bSWFFG\.\w/.test(text), `${key} shows a raw value: ${text.match(/.{0,30}(\[object Object\]|\bundefined\b|\bSWFFG\.\w+).{0,30}/)?.[0]}`);
    await app.close();
  }
});

test("tools: every scene control of the system opens", async (t) => {
  const actor = await t.actor("character");
  const foe = await t.actor("nemesis");
  const [token] = await t.tokens(actor, foe);
  token.object.control();
  const controls = ui.controls.controls.tokens.tools;
  for (const [name, tool] of Object.entries(controls)) {
    if (!/^(ffg|swffg)/i.test(name) || tool.toggle) continue;
    (tool.onChange ?? tool.onClick)?.call(tool, new Event("click"), true);
    await sleep(250);
    for (const app of [...foundry.applications.instances.values()]) if (app.hasFrame) await app.close({ animate: false }).catch(() => null);
  }
});

test("sidebar: the destiny tracker's menu entries open", async (t) => {
  const links = [...document.querySelectorAll(".swffg-destiny a, .ffg-destiny-tracker a, #swffg-destiny a")];
  t.ok(document.querySelector("[class*=destiny]"), "no destiny tracker on the page");
  for (const link of links) if (/Group Manager|Roll Critical|GM Destiny/.test(link.innerText + link.title + (link.dataset.tooltip ?? ""))) {
    link.click();
    await sleep(200);
  }
});
