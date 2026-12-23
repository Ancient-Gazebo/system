/**
 * Sidebar freeze fix (core bug, seen in 14.371).
 *
 * While an ApplicationV2 is rendering, core queues its tab changes until the render is over. The
 * sidebar's first render waits for every tab's own first render, and the chat log's waits for every
 * image in the log to load (ChatLog#_postRender), so on a slow first load the sidebar's tabs do nothing
 * until the last chat image is in.
 *
 * They can also stay dead until a reload. Core's `waitForImages` keeps its callbacks in `img.onload` /
 * `img.onerror`, and every chat message posted waits for the log's images again. A message that arrives
 * while images are still loading overwrites the callbacks the first render is waiting on, and that render
 * never ends. After a reload the images are cached, so there is nothing to wait for.
 *
 * Fix, in three parts:
 *   - the chat log's first scroll to the bottom no longer holds up its render, so nor the sidebar's;
 *   - waiting for images uses event listeners, which cannot overwrite each other, and gives up in the end;
 *   - should a tab hang for some other reason, the sidebar stops waiting for it and the console names it.
 */

/** The longest to wait for the chat log's images before scrolling it anyway, in ms. */
const IMAGES_MS = 15000;
/** The longest the sidebar's first render may wait for its tabs, in ms. */
const TABS_MS = 30000;

/**
 * Core's `ApplicationV2.waitForImages`, safe to call again while an earlier wait is running.
 * @param {HTMLElement} element
 * @returns {Promise<void>}
 */
async function waitForImages(element) {
  const loading = Array.from(element.querySelectorAll("img")).filter((img) => !img.complete);
  if (!loading.length) return;
  const settled = loading.map((img) => new Promise((resolve) => {
    img.addEventListener("load", resolve, { once: true });
    img.addEventListener("error", resolve, { once: true });
  }));
  await Promise.race([Promise.all(settled), new Promise((resolve) => setTimeout(resolve, IMAGES_MS))]);
}

/** Let the chat log finish its first render without waiting for its images. */
function patchChatLog(ChatLog) {
  if (typeof ChatLog?.prototype?._postRender !== "function") return;
  ChatLog.waitForImages = waitForImages;
  const original = ChatLog.prototype._postRender;
  ChatLog.prototype._postRender = async function (context, options) {
    const done = original.call(this, context, options);
    if (!options.isFirstRender || this.isPopout) return done;
    // all that is left is the scroll to the bottom, which can happen in its own time
    done.catch((err) => console.error("starwarsffg | the chat log's first scroll failed", err));
  };
}

/** Stop a tab that never finishes its first render from locking the whole sidebar. */
function patchSidebar(Sidebar) {
  if (typeof Sidebar?.prototype?._onFirstRender !== "function") return;
  const original = Sidebar.prototype._onFirstRender;
  Sidebar.prototype._onFirstRender = async function (context, options) {
    const pending = new Set();
    const restore = [];
    // Note which tabs this render starts and which of them finish. The wrappers go afterwards, also those
    // of tabs core never renders (a player's Scenes tab).
    for (const id of Object.keys(this.constructor.TABS)) {
      const tab = ui[id];
      if (typeof tab?.render !== "function" || Object.hasOwn(tab, "render")) continue;
      const render = tab.render;
      const wrapper = function (...args) {
        pending.add(id);
        const rendering = Promise.resolve(render.apply(this, args));
        const finished = () => pending.delete(id);
        rendering.then(finished, finished);
        return rendering;
      };
      tab.render = wrapper;
      // a module may have put its own on top since: leave that alone
      restore.push(() => {
        if (tab.render === wrapper) delete tab.render;
      });
    }

    let timer;
    const limit = new Promise((resolve) => {
      timer = setTimeout(() => {
        console.warn(`starwarsffg | The sidebar stopped waiting for tabs that did not finish loading in ${TABS_MS / 1000} s: ${Array.from(pending).join(", ") || "none named"}. Its tabs would have stayed unclickable until a reload.`);
        resolve();
      }, TABS_MS);
    });
    try {
      await Promise.race([original.call(this, context, options), limit]);
    } finally {
      clearTimeout(timer);
      for (const undo of restore) undo();
    }
  };
}

/** Call at init, before the sidebar is first drawn. */
export function registerSidebarFreezeFix() {
  patchChatLog(foundry.applications.sidebar?.tabs?.ChatLog);
  patchSidebar(foundry.applications.sidebar?.Sidebar);
}
