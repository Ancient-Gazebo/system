import DestinySession from "./helpers/destiny-session.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * The floating Destiny Tracker chrome widget: shows the light/dark destiny
 * pool, lets users flip points, and shows the menu entries swffg-main passes in
 * (the Group Manager and Playing Tonight beside the points, the others in a row under them). A native
 * ApplicationV2 -- not a form. It is draggable by its body and remembers its
 * position per-user, and never closes via the UI.
 *
 * Rendered exactly once at ready (`dTracker.render(true)` in swffg-main); the
 * pool display is updated in place by the dPool settings' onChange (which
 * rewrites #destinyLight/#destinyDark directly), not by re-rendering.
 * @extends {ApplicationV2}
 */
export default class DestinyTracker extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(object = {}, options = {}) {
    super(options);
    this.object = object;
    // a player's flip is made by the active GM, one after the other
    this._flips = Promise.resolve();
    if (game.user.isGM) game.socket.on("system.starwarsffg", (data) => this._onFlipRequest(data));
    if (options?.menu) {
      this.menu = options.menu;
    }
  }

  static DEFAULT_OPTIONS = {
    id: "destiny-tracker",
    classes: ["starwarsffg"],
    tag: "div",
    window: {
      title: "Destiny Tracker",
    },
  };

  static PARTS = {
    content: {
      root: true,
      template: "systems/starwarsffg/templates/ffg-destiny-tracker.html",
    },
  };

  /**
   * Persistent chrome: the window header is hidden and the widget is never torn
   * down during a session, so close is a no-op to keep stray calls from
   * removing it. (Natively there is no 300x200 minimum to override anymore --
   * the frame shrinks to the widget; CSS provides the 10px gap.)
   * @override
   */
  async close(_options = {}) {
    return this;
  }

  /** @override */
  async _prepareContext(_options) {
    // Get current value
    let destinyPool = { light: game.settings.get("starwarsffg", "dPoolLight"), dark: game.settings.get("starwarsffg", "dPoolDark") };
    let destinyPoolLabel = { light: game.settings.get("starwarsffg", "destiny-pool-light"), dark: game.settings.get("starwarsffg", "destiny-pool-dark") };

    // Filter the menu based on role. The template iterates THIS list, so its indices are what
    // the click handler receives - keep a reference to it rather than indexing back into the
    // unfiltered this.menu, which would fire the wrong entry for any user whose filtered list is
    // shorter than the full one (e.g. a player who only sees the critical roller).
    this.visibleMenu = this.menu.filter((m) => game.user.hasRole(m.minimumRole) || !m.minimumRole);

    // Entries marked `beside` stand to the left of the points, the rest in a row under them. `index` is
    // the place in visibleMenu, whichever of the two lists an entry is drawn in.
    const entries = this.visibleMenu.map((entry, index) => ({ ...entry, index }));

    // Return data
    return {
      destinyPool,
      destinyPoolLabel,
      isGM: game.user.isGM,
      menuBeside: entries.filter((entry) => entry.beside),
      menuBelow: entries.filter((entry) => !entry.beside),
      // Whether there is any menu at all - driven by what this user can actually see,
      // not by isGM, so player-visible entries are not hidden behind a GM-only wrapper.
      hasMenu: this.visibleMenu.length > 0,
      theme: game.settings.get("starwarsffg", "dicetheme"),
    };
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);

    // Restore this user's saved widget position, or default to the lower-left
    // corner (above the players list). The old `innerWidth - screen.width`
    // formula produced a negative left on any window narrower than the screen,
    // rendering the widget off-screen. Clamp so at least a corner stays visible
    // if the window shrank since the position was saved.
    const vw = $(window).width() || 0;
    const vh = $(window).height() || 0;
    const saved = game.settings.get("starwarsffg", "destinyTrackerPosition");
    let left = 10;
    let top = vh - 300;
    if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
      left = saved.left;
      top = saved.top;
    }
    this.setPosition({
      left: Math.min(Math.max(0, left), Math.max(0, vw - 50)),
      top: Math.min(Math.max(0, top), Math.max(0, vh - 50)),
    });

    this._activateListeners($(this.element));
  }

  _activateListeners(html) {
    // Make the widget draggable by its body and remember the position per-user.
    this._setupDragging(html);

    html.find(".dropdown-content a").click((event) => {
      event.preventDefault();
      event.stopPropagation();

      const index = event.currentTarget.dataset.value;
      // Indices are into the role-filtered list the template rendered (see _prepareContext).
      const menu = this.visibleMenu ?? this.menu;
      menu[index]?.callback();
    });

    html.find(".destiny-points").click(async (event) => {
      // Ignore the click that fires at the end of a drag (see _setupDragging).
      if (this._suppressFlip) { this._suppressFlip = false; return; }
      const side = event.currentTarget.dataset.group === "dPoolLight" ? "light" : "dark";
      const typeName = DestinySession.poolLabel(side);
      const add = event.shiftKey;
      const remove = event.ctrlKey || event.metaKey;
      let messageText;

      if (add || remove) {
        if (!game.user.isGM) return void ui.notifications.warn(game.i18n.localize("SWFFG.DestinyGMOnly"));
        const points = DestinySession.pool()[side] + (add ? 1 : -1);
        if (points < 0) return;
        await game.settings.set("starwarsffg", event.currentTarget.dataset.group, points);
        messageText = game.i18n.format(add ? "SWFFG.DestinyAdded" : "SWFFG.DestinyRemoved", { side: typeName });
      } else {
        const empty = DestinySession.emptyReason(side);
        if (empty) return void ui.notifications.warn(empty);
        let pool;
        if (game.user.isGM) {
          pool = await DestinySession.spend(side);
        } else {
          if (!game.users.activeGM) return void ui.notifications.warn(game.i18n.localize("SWFFG.DestinySession.Errors.NoGM"));
          pool = DestinySession.afterSpend(side);
          game.socket.emit("system.starwarsffg", { destinyFlip: side });
        }

        const flipType = side === "light" ? "dPoolDark" : "dPoolLight";
        messageText = `<div class="destiny-flip ${flipType}">
        <div class="destiny-title">${game.i18n.localize("SWFFG.DestinyFlipMessage")}: <span class="${typeName}">${typeName}</span></div>
        <div class="destiny-left ${flipType !== "dPoolDark"} dark">${DestinySession.poolLabel("dark")} ${game.i18n.localize("SWFFG.DestinyFlipRemaining")}: ${pool.dark}</div>
        <div class="destiny-left ${flipType !== "dPoolLight"} light">${DestinySession.poolLabel("light")} ${game.i18n.localize("SWFFG.DestinyFlipRemaining")}: ${pool.light}</div>
        </div>`;
      }

      ChatMessage.create({
        user: game.user.id,
        content: messageText,
      });
    });
  }

  /** A player flipped a point: the active GM flips it, if it is still there. */
  _onFlipRequest(data) {
    const side = data?.destinyFlip;
    if (!["light", "dark"].includes(side) || game.user.id !== game.users.activeGM?.id) return;
    this._flips = this._flips
      .then(() => (DestinySession.emptyReason(side) ? null : DestinySession.spend(side)))
      .catch((err) => CONFIG.logger.warn("Failed to flip a Destiny Point for a player", err));
  }

  /**
   * Make the floating widget draggable by its body and persist the position
   * per-user. The window header is hidden (this is a chrome widget), so V2's
   * built-in header drag is unavailable. A custom pointer-drag is used so it can
   * coexist with the flip-on-click handlers on the destiny points: a click flips
   * a point, a drag (movement past a small threshold) moves the widget.
   * @param {JQuery} html
   */
  _setupDragging(html) {
    const root = this.element;
    const handle = html.find(".swffg-destiny")[0];
    if (!root || !handle) return;
    // The widget body is pointer-events:none by default (so clicks fall through
    // to the canvas); enable it on the drag handle so it can be grabbed.
    handle.style.pointerEvents = "auto";
    handle.style.cursor = "move";

    let active = false;
    let moved = false;
    let sx = 0, sy = 0, startLeft = 0, startTop = 0;

    const onDown = (event) => {
      if (event.button !== 0) return;
      active = true;
      moved = false;
      sx = event.clientX;
      sy = event.clientY;
      const r = root.getBoundingClientRect();
      startLeft = r.left;
      startTop = r.top;
      // Do NOT setPointerCapture here. Capturing on pointerdown retargets the
      // matching pointerup to this handle and suppresses the synthesized `click`
      // on the actual child that was pressed -- so clicks on .destiny-points (the
      // pool flip) and the group-manager menu links (.dropdown-content a) never
      // fire their handlers. Capture is acquired lazily in onMove, only once an
      // actual drag is detected, so a plain click is never swallowed.
    };

    const onMove = (event) => {
      if (!active) return;
      const dx = event.clientX - sx;
      const dy = event.clientY - sy;
      if (!moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        moved = true;
        // This is now a real drag: capture the pointer so movement keeps tracking
        // even if it leaves the handle. (A plain click never reaches here, so its
        // `click` event is left intact -- see onDown.)
        try { handle.setPointerCapture(event.pointerId); } catch (e) { /* ignore */ }
      }
      if (!moved) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = root.offsetWidth;
      const h = root.offsetHeight;
      const left = Math.min(Math.max(0, startLeft + dx), Math.max(0, vw - w));
      const top = Math.min(Math.max(0, startTop + dy), Math.max(0, vh - h));
      this.setPosition({ left, top });
    };

    const onUp = (event) => {
      if (!active) return;
      active = false;
      try { handle.releasePointerCapture(event.pointerId); } catch (e) { /* ignore */ }
      if (moved) {
        // A click is synthesized at the end of a drag; suppress the next flip so
        // dragging across a destiny point does not also flip it. Auto-clear in
        // case the browser does not emit that click (large drags often do not).
        this._suppressFlip = true;
        setTimeout(() => { this._suppressFlip = false; }, 0);
        game.settings.set("starwarsffg", "destinyTrackerPosition", {
          left: this.position.left,
          top: this.position.top,
        });
      }
    };

    handle.addEventListener("pointerdown", onDown);
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  }
}
