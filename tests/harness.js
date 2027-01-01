/**
 * A small live test harness: it runs inside a Foundry world, against the real documents, sheets and rolls.
 *
 * From the console of a GM's client, in a world made for testing (its id has to contain "test"):
 *   const { run } = await import("/systems/starwarsffg/tests/index.js");
 *   await run();            // everything
 *   await run("combat");    // only the tests whose name contains "combat"
 *
 * Every document a test makes through `t.actor`, `t.item`, `t.make`... is deleted once it ends, as are the chat messages
 * posted meanwhile. A console error or an unhandled rejection during a test fails it, unless the test expects one.
 */
const tests = [];

/** @param {string} name  "area: what holds" @param {(t: object) => Promise<void>} fn */
export function test(name, fn) {
  tests.push({ name, fn });
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait until `check` gives something truthy; throws after `ms`. */
export async function until(check, what = "the condition", ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(25);
  }
}

const show = (value) => {
  try {
    return typeof value === "string" ? `"${value}"` : JSON.stringify(value);
  } catch (err) {
    return String(value);
  }
};

class Context {
  constructor() {
    this.made = [];
    this.errors = [];
    // Foundry's own chat notification, when a message is deleted while its card is still sliding in
    // and FFG Star Wars Enhancements still firing its shots at a token the test has deleted
    this.allowed = [/#postNotification/, /at play_animation .*ffg-star-wars-enhancements|ffg-star-wars-enhancements[^]*at play_animation/];
    this.notices = [];
  }

  ok(value, message) {
    if (!value) throw new Error(message ?? "expected something truthy");
  }

  equal(actual, expected, message = "value") {
    if (show(actual) !== show(expected)) throw new Error(`${message}: expected ${show(expected)}, got ${show(actual)}`);
  }

  /** A console error matching this is part of the test. */
  allow(pattern) {
    this.allowed.push(pattern);
  }

  track(document) {
    if (document) this.made.push(document);
    return document;
  }

  async make(cls, data, options = {}) {
    return this.track(await cls.create(data, options));
  }

  actor(type = "character", data = {}, options = {}) {
    return this.make(Actor.implementation, { name: `Test ${type}`, type, ...data }, options);
  }

  item(type, data = {}, options = {}) {
    return this.make(Item.implementation, { name: `Test ${type}`, type, ...data }, options);
  }

  async owned(actor, type, data = {}) {
    const [item] = await actor.createEmbeddedDocuments("Item", [{ name: `Test ${type}`, type, ...data }]);
    await sleep(60);
    return item ? actor.items.get(item.id) : null;
  }

  /** The open test scene with a token for each actor, on the canvas. */
  async tokens(...actors) {
    const scene = await this.make(Scene.implementation, { name: "Test scene", width: 2000, height: 2000, grid: { size: 100 }, tokenVision: false });
    await scene.view();
    await until(() => canvas.ready && canvas.scene?.id === scene.id, "the canvas", 15000);
    const data = [];
    for (const [index, actor] of actors.entries()) {
      const token = await actor.getTokenDocument({ x: 500 + index * 200, y: 500 }, { parent: scene });
      data.push(token.toObject());
    }
    // V14 returns what it created in no particular order
    const made = (await scene.createEmbeddedDocuments("Token", data)).sort((one, other) => one.x - other.x);
    await until(() => made.every((token) => token.object?.targetArrows), "the tokens"); // drawn: core animates a target at once
    return made;
  }

  async cleanup() {
    for (const app of [...foundry.applications.instances.values()]) {
      if (app.id === "ui-top" || !app.hasFrame) continue;
      await app.close({ animate: false, submitted: true }).catch(() => null);
    }
    for (const document of this.made.reverse()) {
      if (document.documentName === "Scene") await endFloatingText();
      if (document.pack || document.collection?.get(document.id)) await document.delete().catch(() => null);
    }
  }
}

/** End the text floating over the tokens (wounds, effects): core's animation throws when its scene goes first, into the next test. */
async function endFloatingText() {
  const { CanvasAnimation } = foundry.canvas.animation;
  for (let turn = 0; turn < 20; turn++) {
    const names = Reflect.ownKeys(CanvasAnimation.animations).filter((name) => CanvasAnimation.animations[name]?.context === canvas.interface);
    if (!names.length) return;
    for (const name of names) CanvasAnimation.terminateAnimation(name); // it fades in, then scrolls: two in a row
    await sleep(10);
  }
}

/** Run the tests whose name contains `filter`. @returns {Promise<{passed: number, failed: object[]}>} */
export async function run(filter = "", { quiet = false } = {}) {
  if (!game.user.isGM) throw new Error("The tests have to be run by a GM.");
  if (!game.world.id.includes("test")) throw new Error(`"${game.world.id}" is no test world: its id has to contain "test".`);
  const words = String(filter).toLowerCase();
  const failed = [];
  let passed = 0;
  let context = null;

  const note = (text) => {
    if (!context || context.allowed.some((pattern) => pattern.test(text))) return;
    context.errors.push(text);
  };
  const consoleError = console.error;
  console.error = (...args) => {
    note(args.map((arg) => (arg instanceof Error ? arg.stack : typeof arg === "string" ? arg : show(arg))).join(" "));
    consoleError.apply(console, args);
  };
  const onError = (event) => note(event.reason?.stack ?? event.error?.stack ?? event.message ?? String(event.reason));
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onError);
  const notify = ui.notifications.notify;
  ui.notifications.notify = function (message, type, options) {
    context?.notices.push({ type: type ?? "info", message: String(message) });
    return notify.call(this, message, type, options);
  };

  try {
    for (const { name, fn } of tests) {
      if (!name.toLowerCase().includes(words)) continue;
      context = new Context();
      const before = new Set(game.messages.keys());
      let problem = null;
      try {
        await fn(context);
        await sleep(30);
      } catch (err) {
        problem = err;
      }
      if (context.errors.length) problem = new Error([problem?.message, ...context.errors].filter(Boolean).join("\n"));
      const finished = context;
      context = null;
      await finished.cleanup();
      const posted = game.messages.filter((message) => !before.has(message.id)).map((message) => message.id);
      if (posted.length) await ChatMessage.implementation.deleteDocuments(posted);
      if (problem) failed.push({ name, error: problem.stack?.includes(problem.message) ? problem.stack : problem.message });
      else passed += 1;
      if (!quiet) console.log(`${problem ? "FAILED" : "ok"}  ${name}${problem ? `\n${problem.message}` : ""}`);
    }
  } finally {
    console.error = consoleError;
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onError);
    ui.notifications.notify = notify;
  }
  console.log(`${passed} passed, ${failed.length} failed`);
  return { passed, failed };
}
