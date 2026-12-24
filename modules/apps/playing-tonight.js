/**
 * Playing Tonight: who has a card on the Stylish Action HUD this session. GM only.
 *
 * One tick per character. Unticking takes the card off everybody's screen, ticking brings it back to its old place;
 * nothing else about the character changes, and neither do the looks the module keeps for its card.
 *
 * The module holds only the characters that are shown (`configuration.actors`), so the whole list and its order are
 * kept here, in the world setting `playingTonight` (`{order: [actor id, ...]}`). A card moved, added or removed in the
 * module itself is taken over the next time the window draws.
 *
 * Opened from the destiny tracker (under the Group Manager button), Configure Settings, or `game.ffg.PlayingTonight.open()`.
 */
import { escapeHTML, loc } from "../helpers/html.js";

const { ApplicationV2 } = foundry.applications.api;
const HUD_ID = "stylish-action-hud";
const THEME = "ffg-datapad";
const SETTING = "playingTonight";
const L = "SWFFG.PlayingTonight";
const t = (key, data) => (data ? game.i18n.format(`${L}.${key}`, data) : game.i18n.localize(`${L}.${key}`));

export default class PlayingTonight extends ApplicationV2 {
  static instance = null;
  /** Writes one after the other: each is worked out from what the last one left. */
  static _queue = Promise.resolve();

  static DEFAULT_OPTIONS = {
    id: "ffg-playing-tonight",
    classes: ["starwarsffg", "ffg-playing-tonight"],
    tag: "div",
    window: { title: `${L}.Title`, icon: "fa-solid fa-users-viewfinder", resizable: true },
    position: { width: 420 },
  };

  /** Whether the module is switched on; its API may not be up yet (the destiny tracker is drawn at ready). */
  static get installed() {
    return !!game.modules.get(HUD_ID)?.active;
  }

  /** Whether the module that shows the cards is there. */
  static get available() {
    return !!game.modules.get(HUD_ID)?.active && !!game.modules.get(HUD_ID).api?.updateConfiguration;
  }

  /** Call once at init. */
  static register() {
    game.settings.register("starwarsffg", SETTING, {
      scope: "world",
      config: false,
      type: Object,
      default: { order: [] },
      onChange: () => this.refresh(),
    });
    if (!this.installed) return;
    game.settings.registerMenu("starwarsffg", SETTING, {
      name: `${L}.Title`,
      label: `${L}.Menu.Label`,
      hint: `${L}.Menu.Hint`,
      icon: "fa-solid fa-users-viewfinder",
      type: PlayingTonight,
      restricted: true,
    });
    const refresh = foundry.utils.debounce(() => {
      this.tidyFirstList();
      this.refresh();
    }, 100);
    Hooks.once("ready", refresh);
    Hooks.on("updateSetting", (setting) => {
      if (setting.key === `${HUD_ID}.configuration`) refresh();
    });
    Hooks.on("userConnected", refresh);
    Hooks.on("createActor", refresh);
    Hooks.on("deleteActor", refresh);
    Hooks.on("updateActor", (_actor, change) => {
      if ("name" in change || "img" in change || "ownership" in change) refresh();
    });
  }

  static open() {
    if (!game.user?.isGM) {
      ui.notifications.warn(t("Error.NotGM"));
      return null;
    }
    if (!this.available) {
      ui.notifications.warn(t("Error.NoModule"));
      return null;
    }
    const app = this.instance ?? new this();
    app.render({ force: true });
    if (app.minimized) app.maximize();
    return app;
  }

  static refresh() {
    if (this.instance?.rendered) this.instance.render();
  }

  /** @override The settings menu makes a new window on every click: hand over to the open one. */
  async render(...args) {
    const open = PlayingTonight.instance;
    if (open && open !== this) {
      open.bringToFront?.();
      return open;
    }
    return super.render(...args);
  }

  /** @override */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    PlayingTonight.instance = this;
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);
    if (PlayingTonight.instance === this) PlayingTonight.instance = null;
  }

  /* -------------------------------------------- */
  /*  The list                                    */
  /* -------------------------------------------- */

  static get configuration() {
    return game.settings.get(HUD_ID, "configuration") ?? {};
  }

  /** Ids of the characters on the HUD now, in the order of their cards. */
  static shown() {
    const actors = this.configuration.actors;
    return (Array.isArray(actors) ? actors : []).filter((id) => game.actors.has(id));
  }

  /** The player characters a world has: owned by a player, and characters rather than pets or ships. */
  static isPlayerCharacter(actor) {
    return actor?.type === "character" && actor.hasPlayerOwner;
  }

  /**
   * Everybody the window lists: the remembered order, with the cards shown put in the order the module has them now,
   * then characters met for the first time.
   * @returns {string[]} actor ids
   */
  static roster() {
    const shown = this.shown();
    const on = new Set(shown);
    const stored = game.settings.get("starwarsffg", SETTING)?.order;
    const order = [...new Set(Array.isArray(stored) ? stored : [])].filter((id) => game.actors.has(id));
    const known = new Set(order);
    const inTurn = shown.filter((id) => known.has(id));
    const out = order.map((id) => (on.has(id) ? inTurn.shift() : id));
    for (const id of shown) if (!known.has(id)) out.push(id);
    const listed = new Set(out);
    const fresh = game.actors.filter((actor) => this.isPlayerCharacter(actor) && !listed.has(actor.id));
    fresh.sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    return [...out, ...fresh.map((actor) => actor.id)];
  }

  /**
   * Show exactly these characters.
   * @param {(id: string, shown: boolean) => boolean} wanted
   */
  static set(wanted) {
    const work = async () => {
      if (!game.user.isGM || !this.available) return;
      const order = this.roster();
      const before = this.shown();
      const on = new Set(before);
      const actors = order.filter((id) => wanted(id, on.has(id)));
      await game.settings.set("starwarsffg", SETTING, { order });
      if (actors.join() === before.join()) return;
      // `_seededPartyActors` tells the module the list was chosen: it does not fill an emptied one again
      await game.modules.get(HUD_ID).api.updateConfiguration({ actors, _seededPartyActors: true });
    };
    this._queue = this._queue.then(work).catch((err) => {
      console.error("Star Wars FFG | Playing Tonight could not be saved", err);
      ui.notifications.error(t("Error.Failed"));
    });
    return this._queue;
  }

  /**
   * The module fills an empty HUD with every actor a player owns: homesteads, ships and droids as much as characters.
   * Leave the player characters of that first list, once: a list the GM has touched is no longer all of them.
   */
  static tidyFirstList() {
    if (!game.users.activeGM?.isSelf || !this.available || game.settings.get("starwarsffg", SETTING)?.order?.length) return;
    const shown = this.shown();
    const owned = game.actors.filter((actor) => actor.hasPlayerOwner).map((actor) => actor.id);
    if (shown.length !== owned.length || !owned.every((id) => shown.includes(id))) return;
    const actors = shown.filter((id) => this.isPlayerCharacter(game.actors.get(id)));
    if (!actors.length || actors.length === shown.length) return;
    this._queue = this._queue
      .then(async () => {
        await game.settings.set("starwarsffg", SETTING, { order: actors });
        await game.modules.get(HUD_ID).api.updateConfiguration({ actors, _seededPartyActors: true });
      })
      .catch((err) => console.error("Star Wars FFG | Playing Tonight could not be saved", err));
  }

  /** Put one character on the HUD, or take it off. */
  static toggle(actorId, on) {
    return this.set((id, shown) => (id === actorId ? on : shown));
  }

  /** The characters of the players who are connected. */
  static connected() {
    return new Set(game.users.filter((user) => user.active && !user.isGM).map((user) => user.character?.id).filter(Boolean));
  }

  /** Take a character off the list for good (one that is no player character, or it would come straight back). */
  static forget(actorId) {
    const work = async () => {
      if (!game.user.isGM || this.shown().includes(actorId)) return;
      await game.settings.set("starwarsffg", SETTING, { order: this.roster().filter((id) => id !== actorId) });
    };
    this._queue = this._queue.then(work).catch((err) => console.error("Star Wars FFG | Playing Tonight could not be saved", err));
    return this._queue;
  }

  /* -------------------------------------------- */
  /*  Drawing                                     */
  /* -------------------------------------------- */

  /** @override */
  async _renderHTML() {
    const Tonight = PlayingTonight;
    const root = document.createElement("div");
    root.className = "ffg-pt";
    const shown = new Set(Tonight.shown());
    const roster = Tonight.roster().map((id) => game.actors.get(id));
    const rows = roster.map((actor) => {
      const on = shown.has(actor.id);
      // whose character it is; failing that, who owns it
      const players = game.users.filter((user) => !user.isGM);
      const assigned = players.filter((user) => user.character?.id === actor.id);
      const users = assigned.length ? assigned : players.filter((user) => actor.testUserPermission(user, "OWNER"));
      const active = users.some((user) => user.active);
      const who = users.length ? users.map((user) => user.name).join(", ") : t("NoPlayer");
      const forget = !on && !Tonight.isPlayerCharacter(actor);
      return `
        <li class="ffg-pt-row${on ? " on" : ""}">
          <label>
            <input type="checkbox" data-actor="${actor.id}" ${on ? "checked" : ""} />
            <span class="ffg-pt-face"><img src="${escapeHTML(actor.img ?? "icons/svg/mystery-man.svg")}" alt="" /></span>
            <span class="ffg-pt-text"><strong>${escapeHTML(actor.name)}</strong><small><i class="ffg-pt-dot${active ? " active" : ""}"></i>${escapeHTML(who)}</small></span>
            <span class="ffg-pt-state">${loc(on ? `${L}.On` : `${L}.Off`)}</span>
            <span class="ffg-pt-switch" aria-hidden="true"></span>
          </label>
          ${forget ? `<button type="button" class="ffg-pt-forget" data-forget="${actor.id}" data-tooltip="${loc(`${L}.Forget`)}" aria-label="${loc(`${L}.Forget`)}"><i class="fa-solid fa-xmark"></i></button>` : ""}
        </li>`;
    });
    const themed = (Tonight.configuration.theme ?? "iron") === THEME;
    root.innerHTML = `
      <div class="ffg-pt-head"><span>${loc(`${L}.Count`, { shown: roster.filter((actor) => shown.has(actor.id)).length, all: roster.length })}</span>
        <div>
          <button type="button" data-pick="all">${loc(`${L}.Everyone`)}</button>
          <button type="button" data-pick="connected" data-tooltip="${loc(`${L}.ConnectedHint`)}">${loc(`${L}.Connected`)}</button>
        </div>
      </div>
      ${rows.length ? `<ul class="ffg-pt-list">${rows.join("")}</ul>` : `<p class="ffg-pt-empty">${loc(`${L}.Empty`)}</p>`}
      <p class="ffg-pt-note">${loc(`${L}.Note`)}</p>
      ${themed ? "" : `<button type="button" class="ffg-pt-theme" data-theme-pick><i class="fa-solid fa-tablet-screen-button"></i> ${loc(`${L}.UseTheme`)}</button>`}`;
    return root;
  }

  /** @override */
  _replaceHTML(result, content) {
    const top = content.querySelector(".ffg-pt-list")?.scrollTop ?? 0;
    const focused = content.contains(document.activeElement) ? document.activeElement.dataset?.actor : null;
    content.replaceChildren(result);
    const list = content.querySelector(".ffg-pt-list");
    if (list) list.scrollTop = top;
    if (focused) content.querySelector(`input[data-actor="${focused}"]`)?.focus();
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element.querySelector(".ffg-pt");
    root?.addEventListener("change", (event) => {
      const id = event.target.dataset?.actor;
      if (id) PlayingTonight.toggle(id, event.target.checked);
    });
    root?.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.dataset.forget) return PlayingTonight.forget(button.dataset.forget);
      if ("themePick" in button.dataset) return PlayingTonight.useTheme();
      if (button.dataset.pick === "all") return PlayingTonight.set((id, on) => on || PlayingTonight.isPlayerCharacter(game.actors.get(id)));
      if (button.dataset.pick === "connected") {
        const here = PlayingTonight.connected();
        if (!here.size) return ui.notifications.warn(t("Error.NobodyConnected"));
        // characters no player has as their own (a companion, an NPC along for the ride) stay as they are
        const assigned = new Set(game.users.filter((user) => !user.isGM).map((user) => user.character?.id).filter(Boolean));
        return PlayingTonight.set((id, on) => here.has(id) || (on && !assigned.has(id)));
      }
    });
  }

  /** The HUD's Datapad look, for everybody. */
  static async useTheme() {
    await game.modules.get(HUD_ID).api.updateConfiguration({ theme: THEME });
    this.refresh();
  }
}
