/** The three importers, each given a small file of its own through the window's file input. */
import { sleep, test, until } from "./harness.js";

const load = (path) => import(`../modules/${path}`);
const rootOf = (app) => (app.element?.jquery ? app.element[0] : app.element);

/** Open an importer window and put `file` in its file input, as a user would. */
async function open(path, file) {
  const { default: Importer } = await load(path);
  const app = new Importer();
  await app.render({ force: true });
  await until(() => app.rendered, path);
  await sleep(100);
  const input = rootOf(app).querySelector('input[type="file"]');
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  return app;
}

async function zipOf(files) {
  const { loadImporterLibs } = await load("helpers/lazy-libs.js");
  await loadImporterLibs();
  const zip = new JSZip();
  for (const [name, text] of Object.entries(files)) zip.file(name, text);
  return zip.generateAsync({ type: "blob" });
}

test("importer: a skill list is read from the picked file", async (t) => {
  // stop short of writing it: a new list reloads the page
  const { set } = game.settings;
  const reload = Object.getOwnPropertyDescriptor(foundry.utils, "debouncedReload");
  const saved = {};
  game.settings.set = async (_scope, key, value) => (saved[key] = value);
  try {
    // without an id it is refused before anything is saved
    t.allow(/Error importing the file|Not a skill list/);
    const bad = await open("importer/skills-list-importer.js", new File(["{}"], "bad.json", { type: "application/json" }));
    rootOf(bad).querySelector(".dialog-button").click();
    await until(() => t.notices.length, "the refusal");
    t.equal(t.notices[0].message, game.i18n.localize("SWFFG.Notifications.Import.Failed"), "notice");
    t.equal(Object.keys(saved), [], "saved");
    t.ok(reload, "nothing to reload with");
  } finally {
    game.settings.set = set;
  }
});

test("importer: adversaries are read from the window's own file", async (t) => {
  const adversary = { name: "Test Thug", type: "Rival", characteristics: { Brawn: 3, Agility: 2, Intellect: 1, Cunning: 2, Willpower: 1, Presence: 1 }, derived: { soak: 4, wounds: 12, strain: 0, defence: [0, 0] }, skills: { Brawl: 2 }, talents: [], abilities: [], weapons: [], gear: [], tags: [] };
  const files = { "media/data/adversaries/thugs.json": JSON.stringify([adversary]) };
  for (const name of ["skills", "weapons", "abilities", "force-powers", "talents", "mods", "qualities"]) files[`media/data/${name}.json`] = "[]";
  const other = await open("importer/data-importer.js", new File(["not a zip"], "other.zip", { type: "application/zip" }));
  const app = await open("importer/swa-importer.js", new File([await zipOf(files)], "sweep-test.zip", { type: "application/zip" }));
  const known = new Set(game.packs.keys());
  rootOf(app).querySelector(".dialog-button").click();
  try {
    await until(() => !app.rendered, "the import", 20000);
    const pack = game.packs.find((entry) => !known.has(entry.collection));
    t.ok(pack, "no compendium was made");
    const [actor] = await pack.getDocuments();
    t.equal([actor?.name, actor?.type, actor?.system.characteristics.Brawn.value, actor?.system.skills.Brawl.rank], ["Test Thug", "rival", 3, 2], "the adversary");
  } finally {
    for (const pack of [...game.packs]) if (!known.has(pack.collection)) await pack.deleteCompendium();
    await other.close();
  }
});

test("importer: an OggDude file is read and Start Import is offered", async (t) => {
  const blob = await zipOf({ "Data/Weapons.xml": "<Weapons></Weapons>" });
  const app = await open("importer/data-importer.js", new File([blob], "oggdude.zip", { type: "application/zip" }));
  const submit = rootOf(app).querySelector("button[type='submit']");
  t.ok(submit.disabled, "Start Import is offered without a file");
  rootOf(app).querySelector("[data-action='loadFile']").click();
  await until(() => !submit.disabled, "Start Import", 8000);
  const boxes = [...rootOf(app).querySelectorAll("input[name='imports']")];
  t.ok(boxes.some((box) => !box.disabled), "nothing can be imported from the file");
  await app.close();
});
