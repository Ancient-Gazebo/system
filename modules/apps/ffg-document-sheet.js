import PopoutEditor from "../popout-editor.js";

import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Native shared base for the system's document sheets (item sheets as of the
 * V2-full migration Stage 3; actor sheets join in Stage 4). Extends Foundry's
 * ApplicationV2 `DocumentSheetV2` directly — no V1 compatibility shim.
 *
 * Provides the system-wide sheet machinery on top of `DocumentSheetV2`:
 *   - submit coalescing (`_onSubmit`) with change-stream batching,
 *   - the inline ProseMirror editor lifecycle (`_activateEditor` / `_saveEditor`),
 *   - a per-document active-tab cache, drag/drop wiring, header-control
 *     projection, dblclick-to-minimize, and the interactive-resize floor.
 *
 * Subclasses provide their data via `getData()` (bridged to native
 * `_prepareContext`) and their listeners via `activateListeners(html)` (bridged
 * to native `_onRender`). The native V2 form pipeline is intentionally neutered
 * (`form.handler = null`); submission flows through the manual `_onSubmit` so
 * the V1 submit-on-change / submit-on-close semantics and the coalescing loop
 * are preserved. See docs/superpowers/plans/2026-05-31-v2-full-migration.md.
 */
export class FFGDocumentSheet extends HandlebarsApplicationMixin(DocumentSheetV2) {
  /**
   * Per-document active-tab cache keyed by `${appName}:${documentUuid}`. Used
   * to persist the active sheet tab across close-and-reopen within a single
   * page session. We intentionally avoid `document.setFlag` here: writing a
   * flag triggers a re-render of the sheet, which re-runs `_activateCoreListeners`
   * and rebinds the `Tabs` instance — racing with the user's click. An
   * in-memory map sidesteps that loop and keeps ephemeral UI state out of the
   * persisted document data. Lost on full page reload, which is acceptable.
   */
  static _activeTabCache = new Map();

  /**
   * Legacy header-button classes belonging to modules that also insert their own row into the
   * rendered header menu. Their legacy button is deliberately not bridged, to avoid a duplicate.
   * LoboWerewolf Hub belongs here too: it draws its own paw button in the header and gives the
   * legacy one an empty handler, so a bridged "LoboWerewolf" row would do nothing when clicked.
   */
  static SELF_RENDERING_HEADER_BUTTONS = new Set(["glitchsmith-actor-sheet-menu", "lw-sheet-dock-btn"]);

  /**
   * Header-menu labels that name the same feature, folded onto one key before deduplicating.
   *
   * The deduplicator matches on the localised label, which collapses the usual case where a module
   * offers the same button both natively and through the legacy hook. Automated Animations does not
   * fit: its legacy button reads "A-A" and its native control reads "Automated Animations", so the
   * two never compare equal and both survive. Keyed alias -> canonical.
   */
  static HEADER_CONTROL_LABEL_ALIASES = new Map([["a-a", "automated animations"]]);

  static DEFAULT_OPTIONS = {
    tag: "div",
    // `app`/`window-app`/`sheet` are the V1-parity hooks; `application` is added
    // by ApplicationV2. `themed`/`theme-light` are hardcoded to match the compat
    // base (FFGDocumentSheetV2) exactly: the system has always shipped its sheets
    // forced to V13 light theme. Letting DocumentSheetV2 derive the theme natively
    // dropped both classes (no per-document theme is configured), which changed the
    // V13 CSS variables the skin/layout depend on — a visual regression (notably
    // the character/rival/nemesis tab-strip height). Keep them for identical output.
    classes: ["app", "window-app", "sheet", "themed", "theme-light"],
    window: {
      contentTag: "form",
      contentClasses: [],
      resizable: true,
    },
    // The native V2 form pipeline is neutered (`handler: null`) so the manual
    // `_onSubmit` is the single submission path; see _initializeApplicationOptions.
    // The *top-level* submit flags below are the V1-parity options the manual
    // pipeline reads via `this.options.*` — distinct from the nested `form.*`
    // framework flags. Subclasses set their own values.
    form: {
      handler: null,
      submitOnChange: false,
      closeOnSubmit: false,
    },
    editable: true,
    submitOnChange: false,
    submitOnClose: false,
    closeOnSubmit: false,
    sheetConfig: true,
    scrollY: [],
    tabs: [],
    dragDrop: [],
    secrets: [],
  };

  static PARTS = {
    sheet: {
      root: true,
      template: "",
    },
  };

  constructor(...args) {
    super(...args);
    this.appId = this.id;
    this._dragDrop = [];
    this._tabs = [];
    this._submitting = false;
    this.editors = {};
    this._token = this.options.token ?? null;
  }

  /**
   * Neuter V2's native form pipeline. Submission is handled manually by
   * `_onChangeInput` / `_onSubmit` to preserve V1 submit-on-change /
   * submit-on-close semantics and the submit-coalescing in `_onSubmit`.
   * Setting `handler: null` removes DocumentSheetV2's own form handler so the
   * manual submit listener bound in `_onRender` is the only submit path. We do
   * this defensively in addition to the DEFAULT_OPTIONS `form.handler: null`.
   */
  _initializeApplicationOptions(options) {
    const initialized = super._initializeApplicationOptions(options);
    initialized.form = {
      ...initialized.form,
      submitOnChange: false,
      closeOnSubmit: false,
      handler: null,
    };
    return initialized;
  }

  get object() {
    return this.document;
  }

  get form() {
    return this.element?.querySelector("form") ?? super.form;
  }

  get isEditable() {
    return (this.options.editable !== false) && super.isEditable;
  }

  /**
   * Disable/enable all form fields for non-editable sheets.
   *
   * DocumentSheetV2 calls this from `_onRender` whenever `!isEditable` (e.g. a
   * locked-compendium item, a limited-permission item, or `flags.readonly`).
   * The native implementation computes its content element as
   * `form.querySelector(".window-content")`, which assumes the form is a *child*
   * of `.window-content`. In our layout the content form element *is* the
   * `.window-content` (tag:"div" + window.contentTag:"form"), so that lookup
   * returns null and the native method throws on `contentEl.querySelectorAll`.
   * Override to fall back to the form itself. Without this, opening any
   * non-editable item/actor sheet crashes during render.
   * @override
   */
  _toggleDisabled(disabled) {
    const form = this.form;
    if (!form) return;
    const framed = this.options.window.frame;
    for (const element of form.elements) {
      if (!framed || element.closest(".window-content")) element.disabled = disabled;
    }
    const contentEl = (framed ? form.querySelector(".window-content") : form) ?? form;
    for (const input of contentEl.querySelectorAll("input[type=image]")) {
      input.disabled = disabled;
    }
    for (const img of contentEl.querySelectorAll("img[data-edit]")) {
      img.classList.toggle("disabled", disabled);
    }
  }

  get _activeTabCacheKey() {
    const uuid = this.document?.uuid;
    if (!uuid) return null;
    return `${this.constructor.name}:${uuid}`;
  }

  get template() {
    return this.options.template;
  }

  // NOTE: `toObject(false)` returns the raw source document data, not the
  // transformed view that ActiveEffects produce. This matches V1 ActorSheet
  // semantics and is required by edit-mode workflows that need unmodified
  // values (see ActorHelpers.beginEditMode).
  getData(_options = {}) {
    const data = this.document.toObject(false);
    const isEditable = this.isEditable;
    return {
      cssClass: isEditable ? "editable" : "locked",
      editable: isEditable,
      document: this.document,
      data,
      limited: this.document.limited,
      options: this.options,
      owner: this.document.isOwner,
      title: this.title,
    };
  }

  _configureRenderParts(options) {
    return {
      sheet: {
        root: true,
        template: this.template,
        scrollable: this.options.scrollY ?? [],
      },
    };
  }

  async _prepareContext(options) {
    return this.getData(options);
  }

  /**
   * Capture the content scroll BEFORE the re-render replaces it. ApplicationV2
   * reuses the content <form> but swaps its innerHTML, which resets scrollTop --
   * so e.g. ticking a tree node's "learned" checkbox (which submits + re-renders)
   * would jump the sheet back to the top. The old DOM is still mounted here, so we
   * read the current scroll; `_onRender` restores it once the new content is in
   * place and the form's overflow has been re-applied. @override
   */
  async _preRender(context, options) {
    await super._preRender(context, options);
    this._ffgScrollTop = this.form?.scrollTop || 0;
    this._captureScrollPositions();
    this._captureOpenEditors();
  }

  /**
   * Show the tab the user is on in the NEW content before it goes into the page. Sheet templates
   * hard-code their first tab as active (the character sheet marks two), and `Tabs` only switched to
   * the real one after insertion, in `_activateCoreListeners`. In between, core's scroll restore in
   * `_syncPartState` forces a layout, so every re-render laid out the template's default tabs and
   * then the real one again. Measured on a 35-item character, main-thread work per re-render:
   * Brave 102-138 ms -> 48-93 ms, Firefox 64-75 ms -> 49-52 ms. @override
   */
  _replaceHTML(result, content, options) {
    const root = result?.sheet;
    if (root instanceof HTMLElement) this._preActivateTabs(root);
    return super._replaceHTML(result, content, options);
  }

  /**
   * Mark the remembered tab active the way `Tabs#activate` will (nav items, then the content's
   * `.tab` elements of the nav's group), so binding `Tabs` afterwards changes nothing. A tab that is
   * not in this content - a module tab, injected by a render hook later - leaves the template as it
   * is, and `_restoreInjectedTab` selects it as before.
   * @param {HTMLElement} root  the new content
   */
  _preActivateTabs(root) {
    const cacheKey = this._activeTabCacheKey;
    const desired = (cacheKey ? this.constructor._activeTabCache.get(cacheKey) : undefined) ?? this._sheetTab;
    if (!desired) return;
    for (const config of this.options.tabs ?? []) {
      const nav = config.navSelector ? root.querySelector(config.navSelector) : null;
      if (!nav) continue;
      const items = nav.querySelectorAll("[data-tab]");
      if (!Array.from(items).some((item) => item.dataset.tab === desired)) continue;
      for (const item of items) item.classList.toggle("active", item.dataset.tab === desired);
      const group = nav.dataset.group;
      const body = !config.contentSelector ? null
        : (root.matches(config.contentSelector) ? root : root.querySelector(config.contentSelector));
      for (const tab of body?.querySelectorAll(".tab[data-tab]") ?? []) {
        if (tab.dataset.group && (tab.dataset.group !== group)) continue;
        tab.classList.toggle("active", tab.dataset.tab === desired);
      }
    }
  }

  /**
   * Stable identity for a scroll container across re-renders. Tabs are keyed by
   * `data-tab` so a changing tab count (module-injected tabs, the optional gear /
   * talent organization tabs) cannot shift one tab's scroll onto another; anything
   * else falls back to its position among that selector's matches.
   */
  _ffgScrollKey(selector, el, index) {
    const tab = el.dataset?.tab;
    return tab ? `${selector}@${tab}` : `${selector}#${index}`;
  }

  /**
   * Remember where each `scrollY` container is scrolled to.
   *
   * ApplicationV2 already restores `scrollable` parts, but it does so inside
   * `_replaceHTML` -- before `_activateCoreListeners` binds Tabs and re-activates the
   * open tab. Sheet templates hard-code the FIRST tab as active, so at that moment the
   * tab the user is actually looking at is still `display: none`, and assigning
   * `scrollTop` to a hidden element does nothing. That is why equipping a weapon /
   * armour / gear item (which updates the item, re-rendering the actor sheet) snapped
   * the list back to the top: on actor sheets `.tab` is the scrolling element, not the
   * form. We therefore keep our own copy and re-apply it from `_onRender`, after the
   * real tab is visible again.
   */
  _captureScrollPositions() {
    const root = this.element;
    if (!root) return;
    const positions = (this._ffgScrollPositions ??= new Map());
    for (const selector of this.options.scrollY ?? []) {
      let index = -1;
      for (const el of root.querySelectorAll(selector)) {
        index += 1;
        // A hidden container (an inactive tab) reports scrollTop 0 regardless of where
        // the user left it, so keep the remembered value instead of zeroing it out.
        if (el.offsetParent === null) continue;
        positions.set(this._ffgScrollKey(selector, el, index), el.scrollTop);
      }
    }
  }

  /** Re-apply the scroll offsets captured in `_preRender`. */
  _restoreScrollPositions() {
    const root = this.element;
    const positions = this._ffgScrollPositions;
    if (!root || !positions?.size) return;
    for (const selector of this.options.scrollY ?? []) {
      let index = -1;
      for (const el of root.querySelectorAll(selector)) {
        index += 1;
        const top = positions.get(this._ffgScrollKey(selector, el, index));
        if (top) el.scrollTop = top;
      }
    }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);

    const form = this.form;
    if (form) {
      this._applyLegacyRootClasses(form, context);
      form.dataset.appid = this.appId;
      // ApplicationV2 reuses the content <form> element across re-renders
      // (only its innerHTML is replaced), so attaching submit/change handlers
      // on every _onRender stacks duplicate listeners. Each duplicate fires
      // its own submit; with submit-coalescing that becomes one redundant
      // document.update per accumulated render. Attach exactly once per form
      // element, guarded by a dataset flag.
      if (!form.dataset.ffgListenersBound) {
        form.dataset.ffgListenersBound = "1";
        // Re-render after a form submit, for the same reason `_onChangeInput` does (see the long
        // note there). Pressing Enter in a text field fires the form's `submit` event rather than
        // `change`, and `_onSubmit` defaults `render` to false - so an Enter-committed edit saved
        // the value but left everything DERIVED from it showing the previous state until the sheet
        // was reopened: the encumbrance offset label, the skill rows' dice-pool previews, the vital
        // track. Clicking away from the same field looked correct, which made it read as flaky
        // rather than as a missing render.
        //
        // Only real DOM submits reach this listener; the internal callers that genuinely need a
        // silent save (`_saveEditor`, the file-picker callback) invoke `_onSubmit` directly with
        // their own render flag and are unaffected.
        form.addEventListener("submit", (event) => this._onSubmit(event, { render: true }));
        form.addEventListener("change", this._onChangeInput.bind(this));
      }
    }
    this.element.dataset.appid = this.appId;

    this._installHeaderControlDeduplicator();
    this._projectLegacyHeaderControls();
    this.element.querySelector(":scope > .window-resize-handle")?.classList.add("window-resizable-handle");

    this._bindHeaderMinimize();

    const html = $(form ?? this.element);
    this._activateCoreListeners(html);
    this.activateListeners(html);
    this._callLegacyRenderHook(html, context);
    // Deferred to the next frame on purpose. ApplicationV2 dispatches its own
    // `render<ClassName>` hook only AFTER this method's promise resolves
    // (ApplicationV2#_doEvent calls the handler, then #dispatchEvent), and that is the
    // hook modules actually inject their tabs from -- the netrunning module listens for
    // `renderActorSheetFFG`. Restoring synchronously here still ran before the tab
    // existed. A microtask is not enough either, since the dispatch happens in the
    // promise continuation; rAF clears the whole task.
    requestAnimationFrame(() => {
      this._restoreInjectedTab();
      // A module tab only becomes visible here, so its scroll has to be re-applied
      // after the fact; the containers already restored below are unaffected.
      this._restoreScrollPositions();
    });
    this._activateEditors();

    // --- Window size stability: no auto-resize on re-render ---
    // ApplicationV2 re-forces a position dimension back to "auto" on EVERY
    // re-render whenever the static `this.options.position` dimension is "auto"
    // (the base ApplicationV2 default for any dimension a subclass didn't pin in
    // DEFAULT_OPTIONS -- e.g. item sheets set only `width`, so `height` stays
    // "auto"). That re-measures the content and snaps the window to fit it on
    // any change (selecting an upgrade, editing a field...). We only want the
    // window to resize via the resize handle or minimize. Once the LIVE position
    // has a numeric dimension (the per-type sizing sets it), copy it into
    // `this.options.position` so the auto-forcing stops -- this mirrors what V13
    // itself does after a manual resize (#onResize writes options.position[dim]).
    // Skip while (un)minimizing so we don't freeze the collapsed-header height.
    if (!this.minimized && !this._minimizing && this.options?.position) {
      for (const dim of ["width", "height"]) {
        if (typeof this.position?.[dim] === "number" && this.options.position[dim] === "auto") {
          this.options.position[dim] = this.position[dim];
        }
      }
    }

    // Restore the pre-render content scroll (captured in _preRender) now that the
    // new content is in place and activateListeners has re-applied the form's
    // overflow, so a re-render (e.g. a tree checkbox submit) keeps the scroll.
    // The form is the scroller on the flat editor windows; on actor/item sheets it
    // is the active `.tab` / `.sheet-body`, handled by the per-container restore --
    // which must run here rather than in _replaceHTML because Tabs only re-activated
    // the open tab a few lines above.
    if (this._ffgScrollTop && this.form) this.form.scrollTop = this._ffgScrollTop;
    this._restoreScrollPositions();
  }

  _applyLegacyRootClasses(form, context = {}) {
    form.setAttribute("autocomplete", "off");
    form.classList.toggle("editable", this.isEditable);
    form.classList.toggle("locked", !this.isEditable);

    for (const cls of this._getLegacyRootClasses(context)) {
      if (cls) form.classList.add(cls);
    }
  }

  /**
   * Actions from V13's controls-dropdown that we mirror as inline,
   * V1-style labeled links in the window header. Empty by default: the
   * V13 `×` icon already covers Close, and every other dropdown entry
   * (Configure Sheet, Prototype Token, Copy Document ID, etc.) is fine
   * to stay inside the `⋮` menu. The only inline header link the user
   * actually wants is Sheet Options, which ActorOptions/ItemOptions
   * inject directly — not via this projection.
   */
  static LEGACY_HEADER_ACTIONS = new Set();

  /**
   * Lower bound for interactive resize. ApplicationV2's setPosition writes
   * width/height unconditionally, so without this a user can drag the resize
   * handle down to a few pixels and leave a sheet unusable. Subclasses with
   * type-specific floors override `_minDimensions()`.
   */
  static MIN_DIMENSIONS = { width: 300, height: 200 };

  _minDimensions() {
    return this.constructor.MIN_DIMENSIONS;
  }

  /**
   * Restore V1's dblclick-header-to-minimize toggle. V13's ApplicationV2 only
   * exposes minimize via the controls-dropdown; dblclicking the header
   * otherwise just selects the title text (visible as a black highlight).
   * Listen in the capture phase so we run before any V13 internal handler
   * that might stop propagation, and dedupe via a dataset flag.
   */
  _bindHeaderMinimize() {
    const header = this.element?.querySelector(":scope > .window-header");
    if (!header || header.dataset.ffgMinimizeBound) return;
    header.dataset.ffgMinimizeBound = "1";
    header.addEventListener("dblclick", (event) => {
      // V13's ApplicationV2 already binds its own #onWindowDoubleClick on
      // the same header in the bubble phase, and its filter only ignores
      // elements with a `data-action` attribute. So a dblclick on our
      // injected Sheet Options <a>, on legacy-header-action links, or on
      // anything else without data-action would still minimize via V13's
      // handler. Run in capture phase and, when the dblclick is on an
      // interactive control, stopImmediatePropagation to prevent V13's
      // handler from also firing.
      if (event.target.closest("button, a, [data-action], input, select, label, .ffg-sheet-options, .legacy-header-action")) {
        event.stopImmediatePropagation();
        return;
      }
      // Title-area dblclick: V13 will handle the actual minimize itself,
      // we just need to not interfere. Clear the text selection the first
      // click leaves behind.
      window.getSelection?.()?.removeAllRanges?.();
    }, true);
  }

  setPosition(position = {}) {
    // V13's _updatePosition reads `el.parentElement.offsetWidth` and only
    // guards against the element itself being null, not against the element
    // being detached. If setPosition fires before the element is inserted
    // into the DOM (race during initial render, especially when reopening a
    // sheet) it throws a "Cannot read properties of null (reading
    // 'offsetWidth')". Skip the call in that case -- V13 will reapply the
    // position via its render flow once the element is attached.
    if (!this.element?.parentElement) return position;
    // While the window is minimizing or already minimized, V13 calls
    // setPosition with header-only dimensions (~30px height). Clamping those
    // up to the interactive-resize minimum prevents the collapse and leaves
    // the window stuck at an awkward in-between size.
    if (this._minimizing || this.minimized) return super.setPosition(position);
    const min = this._minDimensions();
    const clamped = { ...position };
    if (typeof clamped.width === "number" && clamped.width < min.width) clamped.width = min.width;
    if (typeof clamped.height === "number" && clamped.height < min.height) clamped.height = min.height;
    return super.setPosition(clamped);
  }

  async minimize(...args) {
    this._minimizing = true;
    try {
      return await super.minimize(...args);
    } finally {
      this._minimizing = false;
    }
  }

  /**
   * Collapse duplicate entries out of this sheet's header (⋮) menu.
   *
   * Wrapping `_getHeaderControls` -- on the prototype OR on the instance -- cannot see the whole
   * menu, which is why every bridged button in a typical install was still listed twice. Foundry
   * does not build the menu from that method's return value directly: `_headerControlButtons()`
   * passes it through `_doEvent`, which fires `getHeaderControls<ClassName>` for every class in the
   * inheritance chain (`getHeaderControlsItemSheetFFG` ... `getHeaderControlsApplicationV2`) with
   * the array as an argument. Modules push their native entries in from those hooks, i.e. strictly
   * AFTER `_getHeaderControls` has returned. Anything comparing against that return value is
   * therefore comparing against a list the native entries are not in yet, and the legacy copy the
   * bridge added is kept for want of anything to match it to.
   *
   * `_headerControlButtons` is the seam after those hooks, and the single funnel core uses for both
   * the (⋮) menu and the header's hidden-state toggle. An own property on the INSTANCE shadows the
   * prototype chain, so this runs outermost; it calls through -- so every module's contribution is
   * still collected -- and only then removes repeats, keeping menu order otherwise intact.
   * @private
   */
  _installHeaderControlDeduplicator() {
    if (Object.prototype.hasOwnProperty.call(this, "_headerControlButtons")) return;
    Object.defineProperty(this, "_headerControlButtons", {
      configurable: true,
      writable: true,
      enumerable: false,
      value: function* (...args) {
        const chain = Object.getPrototypeOf(this)?._headerControlButtons;
        const controls = typeof chain === "function" ? [...chain.apply(this, args)] : [];

        // Labels may be literal text or a localisation key depending on the contributor, so
        // compare what the user will actually read, then fold known aliases onto one key.
        const keyOf = (control) => {
          const raw = String(control?.label ?? "").trim();
          if (!raw) return "";
          const key = (game.i18n?.localize(raw) ?? raw).trim().toLowerCase();
          return FFGDocumentSheet.HEADER_CONTROL_LABEL_ALIASES.get(key) ?? key;
        };
        const isBridged = (control) => String(control?.action ?? "").startsWith("ffgLegacyHeader-");

        // When the same feature reaches the menu both natively and through the legacy bridge, the
        // bridged copy is the one to drop wherever it sits in the order: the native entry is the
        // module's maintained path, and its handler is the one the module keeps working.
        const native = new Set(controls.filter((c) => !isBridged(c)).map(keyOf).filter(Boolean));

        const seen = new Set();
        for (const control of controls) {
          const key = keyOf(control);
          if (key) {
            if (isBridged(control) && native.has(key)) continue;
            if (seen.has(key)) continue;
            seen.add(key);
          }
          yield control;
        }
      },
    });
  }

  _projectLegacyHeaderControls() {
    const header = this.element.querySelector(":scope > .window-header");
    const dropdown = this.element.querySelector(":scope > menu.controls-dropdown");
    if (!header) return;

    header.querySelectorAll(":scope > .legacy-header-action").forEach((el) => el.remove());

    if (!dropdown) return;
    const allowed = this.constructor.LEGACY_HEADER_ACTIONS;
    const sources = [
      ...dropdown.querySelectorAll(":scope > .header-control[data-action]"),
      ...header.querySelectorAll(":scope > button.header-control[data-action='close']"),
    ].filter((source) => allowed.has(source.dataset.action));
    if (!sources.length) return;

    const anchor = header.querySelector(":scope > [data-action='toggleControls']") ?? header.lastElementChild;
    for (const source of sources) {
      const action = source.dataset.action;
      const button = source.matches("button") ? source : source.querySelector("button");
      const rawLabel = (source.querySelector(".control-label")?.textContent ?? source.dataset.tooltip ?? source.ariaLabel ?? button?.ariaLabel ?? "").trim();
      const label = this._getLegacyHeaderActionLabel(action, rawLabel);
      if (!action || !label) continue;

      const link = document.createElement("a");
      link.className = "legacy-header-action";
      link.dataset.action = action;
      link.innerHTML = `${source.querySelector("i")?.outerHTML ?? ""} <span>${label}</span>`;
      link.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        button?.click();
      });
      // Keep the header's window-drag (ApplicationV2 `#onWindowDragStart`) from
      // engaging on a press that begins on this link: a press with any cursor
      // movement otherwise triggers `header.setPointerCapture()`, which eats the
      // synthesized `click`. Same mechanism/fix as the Sheet Options button in
      // actor-ffg-options.js / item-ffg-options.js. (LEGACY_HEADER_ACTIONS is
      // empty today, so no links are projected -- this guards the path if it is
      // ever populated.)
      link.addEventListener("pointerdown", (event) => event.stopPropagation());
      header.insertBefore(link, anchor);
    }
  }

  _getLegacyHeaderActionLabel(action, fallback) {
    switch (action) {
      case "configureSheet":
        return "Sheet";
      case "close":
        return game.i18n.localize("SWFFG.ButtonClose") || "Close";
      default:
        return fallback;
    }
  }

  _getLegacyRootClasses(_context = {}) {
    return [];
  }

  _callLegacyRenderHook(html, context = {}) {
    const documentName = this.document?.documentName;
    if (!documentName) return;

    Hooks.callAll(`render${documentName}Sheet`, this, html, context);
  }

  _callLegacyCloseHook(html) {
    const documentName = this.document?.documentName;
    if (!documentName) return;

    Hooks.callAll(`close${documentName}Sheet`, this, html);
  }

  async close(options = {}) {
    // Block any render attempts that fire while we're closing. The submit-on-
    // close path runs `document.update`, which can trigger BOTH Foundry's
    // auto-render-on-update hook AND an explicit `this.render(true)` from
    // legacy helpers (see ItemHelpers.itemUpdate / ActorHelpers.updateActor).
    // Either one will race with super.close and re-attach the DOM, leaving
    // the user feeling like × did nothing. The `_closing` flag is consulted
    // by our overridden `render()` to bail out cleanly.
    this._closing = true;
    try {
      if (this.options.submitOnClose && options.submit !== false && this.form && this.isEditable) {
        const event = new Event("submit", { cancelable: true });
        try {
          await this._onSubmit(event, { preventClose: true, render: false });
        } catch (err) {
          // A failed submit-on-close must NEVER trap the window open: the user
          // clicked × and expects it to close. Log and continue to tear down
          // (this matches Foundry's own close, which does not block on submit).
          // This was the minion close-button bug: submit-on-close threw and the
          // unguarded await aborted close() before super.close() ever ran.
          console.error("starwarsffg | submit-on-close failed; closing anyway", err);
        }
      }
      // Fire while the form is still in the DOM so legacy listeners can inspect it.
      const form = this.form;
      if (form) this._callLegacyCloseHook($(form));
      // Tear down any editor still mounted. Core's <prosemirror> element does
      // this for itself in disconnectedCallback, but the legacy `{{editor}}`
      // path we use calls ProseMirrorEditor.create directly, and that registers
      // the instance in a static Map keyed by a random uuid which ONLY
      // `destroy()` removes. Closing with an editor open therefore strands the
      // EditorView and its detached DOM in core for the rest of the session,
      // once per open, forever.
      this._destroyOpenEditors();
      return await super.close(options);
    } catch (err) {
      console.error("starwarsffg | sheet failed to close (super.close threw)", err);
      throw err;
    } finally {
      this._closing = false;
    }
  }

  async render(options, _options) {
    if (this._closing) return this;
    return super.render(options, _options);
  }

  /**
   * Install the V1 header-button bridge on a sheet class, wrapping whatever is already there.
   *
   * V1 sheets let modules add header buttons by pushing `{label, icon, class, onclick}` onto an
   * array passed to `get<Document>SheetHeaderButtons`. ApplicationV2 never fires that hook and
   * builds its menu from `_getHeaderControls()`, so a module still using it contributes nothing
   * and reports nothing -- the button is simply absent. Five modules in a typical install do this.
   *
   * This deliberately wraps the class prototype at FIRST RENDER rather than living inside
   * `_getHeaderControls` itself. Modules that have been updated patch that same method from their
   * own `ready`, so they sit OUTSIDE this class's implementation: bridging from within it appends
   * the legacy entries before those modules add their native ones, and a module offering both
   * routes is then listed twice. Wrapping late puts this outermost, where the complete list is
   * visible and duplicates can actually be detected.
   * @param {Object} proto a sheet class prototype
   */
  static installLegacyHeaderButtonBridge(proto) {
    if (!proto || typeof proto._getHeaderControls !== "function") return;
    if (Object.prototype.hasOwnProperty.call(proto, "_ffgLegacyHeaderBridge")) return;
    Object.defineProperty(proto, "_ffgLegacyHeaderBridge", { value: true, enumerable: false });

    const original = proto._getHeaderControls;
    proto._getHeaderControls = function (...args) {
      const controls = original.apply(this, args) ?? [];
      const documentName = this.document?.documentName;
      if (!documentName) return controls;

      const legacy = [];
      try {
        Hooks.callAll(`get${documentName}SheetHeaderButtons`, this, legacy);
      } catch (err) {
        CONFIG.logger?.warn?.("Legacy header button hook failed", err);
        return controls;
      }
      if (!legacy.length) return controls;

      // Compared against the FULL list, including entries added by modules that wrapped this
      // method after us. `onClick`/`onclick` are both accepted: modules written across the
      // transition use either, and one module here uses both spellings in different entries.
      // Compare LOCALISED labels. Control labels are commonly localisation keys that Foundry
      // resolves when it renders the menu, while a legacy button's label is usually literal text.
      // Matching raw strings therefore misses a module contributing "GLITCHSMITH.Open" natively
      // and "GlitchSmith" through the old hook -- two different strings that render identically,
      // which is exactly how that entry stayed duplicated after the ordering fix.
      const normalise = (value) => {
        const raw = String(value ?? "").trim();
        if (!raw) return "";
        return (game.i18n?.localize(raw) ?? raw).trim().toLowerCase();
      };
      const seen = new Set(controls.map((c) => normalise(c?.label)).filter(Boolean));
      for (const button of legacy) {
        // Some modules register a legacy header button AND insert their own row into the rendered
        // menu. Bridging their button then produces a second, identical row that no pass over the
        // control list can detect, because their own row never appears in it. Pruning the rendered
        // menu instead leaves the box at the height it was measured at, so the removed row shows
        // as a blank strip. Skipping the bridge for them is the only approach that leaves the menu
        // correct at every layer.
        if (FFGDocumentSheet.SELF_RENDERING_HEADER_BUTTONS.has(String(button?.class ?? ""))) continue;
        const label = button?.label;
        const handler = button?.onClick ?? button?.onclick;
        const key = normalise(label);
        if (!key || typeof handler !== "function" || seen.has(key)) continue;
        seen.add(key);
        controls.push({
          // Namespaced so it cannot collide with a core action name.
          action: `ffgLegacyHeader-${button.class ?? label}`.replace(/[^\w-]/g, "-"),
          icon: button.icon ?? "fa-solid fa-square",
          label,
          onClick: (...handlerArgs) => handler.apply(this, handlerArgs),
        });
      }
      return controls;
    };
  }

  activateListeners(_html) {}

  /**
   * Re-select a tab contributed by a module, once the render hook has had a chance to add it.
   *
   * Called after `_callLegacyRenderHook`. Without this, any sheet re-render triggered while a
   * module-injected tab was open (e.g. the netrunning module's tab, while editing a deck's
   * architecture) dropped the user back onto the first tab, because the tab did not exist at the
   * moment Tabs was bound. Does nothing when the remembered tab is a native one — those are
   * already handled by the `initial` option — or when it still is not present in the DOM.
   */
  _restoreInjectedTab() {
    const desired = this._pendingTabRestore;
    this._pendingTabRestore = null;
    const root = this.element;
    if (!desired || !root || !this._tabs?.length) return;
    const selector = `[data-tab="${CSS.escape(desired)}"]`;
    for (const tabs of this._tabs) {
      if (tabs.active === desired) return;
      const scoped = tabs.group ? `[data-group="${CSS.escape(tabs.group)}"]${selector}` : selector;
      if (!root.querySelector(scoped)) continue;
      tabs.activate(desired);
      const cacheKey = this._activeTabCacheKey;
      if (cacheKey) this.constructor._activeTabCache.set(cacheKey, desired);
      return;
    }
  }

  _activateCoreListeners(html) {
    const root = html[0];
    if (!root) return;

    const cacheKey = this._activeTabCacheKey;
    // Remember the tab we WANT before constructing any Tabs instance. Modules inject their own
    // tabs from the `renderActorSheet` hook, which fires after this runs, so at bind time a
    // module tab is not in the DOM yet: Tabs falls back to the first tab AND fires its callback,
    // which overwrites the cache below with that fallback. Capturing the value up front keeps the
    // real target available to _restoreInjectedTab() once the hook has run.
    this._pendingTabRestore = (cacheKey ? this.constructor._activeTabCache.get(cacheKey) : undefined) ?? this._sheetTab ?? null;
    this._tabs = (this.options.tabs ?? []).map((tabConfig) => {
      const cached = cacheKey ? this.constructor._activeTabCache.get(cacheKey) : undefined;
      const tabs = new foundry.applications.ux.Tabs({
        ...tabConfig,
        initial: cached ?? this._sheetTab ?? tabConfig.initial,
        callback: (_event, _tabs, active) => {
          this._sheetTab = active;
          if (cacheKey) this.constructor._activeTabCache.set(cacheKey, active);
        },
      });
      tabs.bind(root);
      return tabs;
    });

    this._dragDrop = (this.options.dragDrop ?? []).map((dragDropConfig) => {
      const dragDrop = new foundry.applications.ux.DragDrop({
        ...dragDropConfig,
        permissions: {
          dragstart: this._canDragStart.bind(this),
          drop: this._canDragDrop.bind(this),
          ...(dragDropConfig.permissions ?? {}),
        },
        callbacks: {
          dragstart: this._onDragStart.bind(this),
          dragover: this._onDragOver.bind(this),
          drop: this._onDrop.bind(this),
          ...(dragDropConfig.callbacks ?? {}),
        },
      });
      dragDrop.bind(root);
      return dragDrop;
    });

    if (this.isEditable) {
      html.find("img[data-edit]").on("click", this._onEditImage.bind(this));
      html.find("button.file-picker").on("click", this._activateFilePicker.bind(this));
    }
  }

  /**
   * Wire the V1 `{{editor}}` helper's Edit button to mount a ProseMirror
   * editor inline. V13's HandlebarsApplicationMixin does not auto-bind this;
   * the V1 FormApplication did. The helper emits
   * `.editor-content[data-edit="<name>"]` with a sibling `.editor-edit`
   * anchor inside a `.editor` container.
   */
  _activateEditors() {
    const root = this.element;
    if (!root) return;
    for (const content of root.querySelectorAll(".editor-content[data-edit]")) {
      const name = content.dataset.edit;
      if (!name) continue;
      const containerEl = content.closest(".editor");
      const button = containerEl?.querySelector(".editor-edit");
      // Register the field BEFORE anything else -- an entry has to exist for
      // every {{editor}} field on every render, open or not. See _registerEditorField.
      this._registerEditorField(name, content, containerEl, button);
      if (!button || button.dataset.editorBound) continue;
      button.dataset.editorBound = "1";
      button.addEventListener("click", (event) => {
        event.preventDefault();
        this._activateEditor(name, content, containerEl, button);
      });
    }
    this._restoreOpenEditors();
  }

  /**
   * Keep `this.editors` in sync with the DOM this render just produced.
   *
   * Two separate failures depend on an entry existing for a CLOSED editor:
   *
   * 1. FormDataExtended writes the `[data-edit]` element's innerHTML back into
   *    the field for any name it does not find in `editors`
   *    (`#processEditableHTML`). That div holds the ENRICHED content, so every
   *    unrelated submit -- renaming the item, ticking a checkbox, any
   *    submit-on-change -- silently replaced `system.description` /
   *    `system.biography` with its own enriched rendering. V1 avoided this by
   *    registering every `.editor-content[data-edit]` at render time with a null
   *    instance (FormApplication#_activateEditor); the V2 port only registered on
   *    the Edit click, so the window between renders was unprotected.
   * 2. An entry left over from a PREVIOUS render points at DOM this render just
   *    detached. `_activateEditor` reads it as a live editor and refuses to mount
   *    a new one (the Edit button goes dead for the life of the sheet), while
   *    FormDataExtended keeps serializing that orphan's stale content over the
   *    field on every later submit.
   */
  _registerEditorField(name, contentEl, containerEl, buttonEl) {
    const existing = this.editors[name];
    // Still mounted in the live document: a genuinely open editor, leave it be.
    if (existing?.instance?.view?.dom?.isConnected) return;
    // Orphaned by this render -- tear the dead instance down before replacing it.
    if (existing?.instance) this._destroyEditor(name);
    this.editors[name] = {
      instance: null,
      options: { engine: "prosemirror", target: name, button: true, owner: this.isEditable },
      active: false,
      button: buttonEl,
      container: containerEl,
      content: contentEl,
    };
  }

  /**
   * Snapshot the live content of any open editor before the re-render throws its
   * DOM away, so `_restoreOpenEditors` can re-open it with the user's in-progress
   * text. Without this, a re-render that lands mid-edit (an Active Effect sync
   * after a rename, another client's update, a submit-on-change elsewhere on the
   * sheet) silently discarded whatever had been typed.
   */
  _captureOpenEditors() {
    // Anything still queued from a previous render (its re-mount was interrupted
    // by this render) has to survive, or the captured text is lost.
    const pending = this._pendingEditors ?? new Map();
    for (const [name, state] of Object.entries(this.editors ?? {})) {
      const view = state?.instance?.view;
      // Skip editors being torn down by _saveEditor: that teardown owns the re-render.
      if (state?._saving || !view?.dom?.isConnected) continue;
      try {
        pending.set(name, ProseMirror.dom.serializeString(view.state.doc.content));
      } catch (err) {
        CONFIG.logger?.warn?.("starwarsffg | failed to capture open editor content", err);
      }
    }
    this._pendingEditors = pending.size ? pending : null;
  }

  /** Re-open the editors captured in `_captureOpenEditors` against the new DOM. */
  _restoreOpenEditors() {
    const pending = this._pendingEditors;
    if (!pending?.size) return;
    for (const [name, content] of [...pending]) {
      const state = this.editors[name];
      if (!state || state.instance) continue;
      // Drop the queued copy only once the editor is actually mounted again: a
      // render landing mid-mount leaves the entry queued for the next one.
      this._activateEditor(name, state.content, state.container, state.button, content)
        .then(() => {
          if (this.editors[name]?.instance) this._pendingEditors?.delete(name);
        })
        .catch((err) => CONFIG.logger?.warn?.("starwarsffg | failed to re-open editor", err));
    }
  }

  async _activateEditor(name, contentEl, containerEl, buttonEl, initialContent) {
    // A live editor is already open for this field — nothing to do. The DOM check
    // matters: a re-render detaches the view without destroying it, and treating
    // that corpse as "open" is what used to brick the Edit button.
    if (this.editors[name]?.instance?.view?.dom?.isConnected) return;
    // A stale/half-open entry (e.g. a prior save that failed to mount) would
    // otherwise permanently brick the edit button via the guard above. Clear
    // it so this click can mount a fresh editor.
    if (this.editors[name]) this._destroyEditor(name);
    if (!contentEl?.isConnected) return;
    const initial = initialContent ?? foundry.utils.getProperty(this.document, name) ?? "";
    const { ProseMirrorEditor } = foundry.applications.ux;

    // Register a FormDataExtended-compatible entry BEFORE create() resolves.
    // FormDataExtended iterates `editors` and, for each entry whose
    // `options.engine === "prosemirror"`, serializes the live document out of
    // `instance.view`. Omitting this shape causes both the editor instance
    // AND the matching [data-edit] node to be skipped -- silently losing
    // unsaved content on submit-on-close.
    const state = this.editors[name] = {
      instance: null,
      options: { engine: "prosemirror", target: name, button: true, owner: this.isEditable },
      active: true,
      button: buttonEl,
      container: containerEl,
      content: contentEl,
    };

    // The engine classes have to be on the container BEFORE the editor mounts.
    // Core scopes every ProseMirror menu variable to `.prosemirror` /
    // `prose-mirror` (--menu-button-height, --menu-padding, --menu-height, the
    // menu background) along with the flex layout of .menu-container /
    // .editor-container, and ProseMirrorMenu measures and CACHES its button
    // widths the instant it is built (#render -> #recordSizes). Adding the class
    // after `create()` resolved meant that first measurement ran with none of it
    // applied: default-sized buttons on a `flex-wrap: nowrap` row, too wide for
    // the sheet, so the toolbar was clipped and Save sat off the right edge until
    // something forced the menu to re-render and re-measure (typing in the
    // editor, or a re-render triggered by editing the name).
    containerEl?.classList.add("editor-active", "prosemirror");

    let editor;
    try {
      editor = await ProseMirrorEditor.create(contentEl, initial, {
        document: this.document,
        fieldName: name,
        relativeLinks: true,
        plugins: {
          // destroyOnSave:false -- our _saveEditor owns the teardown. If the menu
          // destroyed the view on "Save and Close", it would race _saveEditor's
          // _onSubmit, which reads the (now dead) view via FormDataExtended and
          // saves empty, and would leave this.editors[name] stale (bricking the
          // edit button). Letting our code destroy keeps the view alive until
          // after the value is read and the document updated.
          menu: ProseMirror.ProseMirrorMenu.build(ProseMirror.defaultSchema, {
            destroyOnSave: false,
            onSave: () => this._saveEditor(name, { remove: true }),
          }),
          keyMaps: ProseMirror.ProseMirrorKeyMaps.build(ProseMirror.defaultSchema, {
            onSave: () => this._saveEditor(name, { remove: true }),
          }),
        },
      });
    } catch (err) {
      containerEl?.classList.remove("editor-active", "prosemirror");
      throw err;
    }

    // A re-render during the await above already replaced this record (and threw
    // away the DOM we just mounted into): drop the stillborn editor rather than
    // publishing it as the live one.
    if (this.editors[name] !== state || !contentEl.isConnected) {
      try { editor.destroy(); } catch (_e) { /* nothing mounted */ }
      containerEl?.classList.remove("editor-active", "prosemirror");
      return;
    }
    state.instance = editor;
    // Hide the "edit" pencil while editing: clicking it mid-edit re-enters
    // _activateEditor and breaks the live view. Inline style so it wins over
    // any theme CSS. The post-save re-render provides a fresh, visible button.
    if (buttonEl) buttonEl.style.display = "none";
  }

  async _saveEditor(name, { remove = true } = {}) {
    const state = this.editors[name];
    if (!state?.instance?.view || state._saving) return;
    state._saving = true;
    // The content is being committed to the document: drop any queued copy so the
    // post-save render does not re-open the editor from it.
    this._pendingEditors?.delete(name);
    // Route through the normal submit pipeline so ItemHelpers.itemUpdate /
    // ActorHelpers.updateActor run AE sync, talent propagation, attribute
    // reshaping, and XP logging. FormDataExtended pulls the editor value out
    // of state.instance via the engine="prosemirror" entry on this.editors --
    // the view is still alive here because the menu no longer destroys on save.
    //
    // Submit with render:false and re-render explicitly afterwards. We cannot
    // rely on document.update's auto-render: if the content was unchanged the
    // update is a no-op that fires no hook and no render, leaving the editor
    // we just destroyed without its {{editor}} block restored (broken view).
    // The explicit render runs in finally so the block is always rebuilt, even
    // on an unchanged save or a failed submit.
    try {
      const event = new Event("submit", { cancelable: true });
      await this._onSubmit(event, { preventClose: true, render: false });
    } finally {
      // keepEngineClass: the render below replaces the container anyway, and
      // stripping `.prosemirror` first un-styles the toolbar left in the DOM
      // (destroy() does not remove it), flashing every dropdown open.
      if (remove) this._destroyEditor(name, { keepEngineClass: true });
      else state._saving = false;
      // Awaited: until the re-render lands, the form still holds the torn-down
      // editor's markup, and any submit in that window would capture it.
      await this.render(true);
    }
  }

  /**
   * Destroy every mounted editor on this sheet. Safe to call when none are
   * open: `_destroyEditor` already no-ops on a missing or torn-down record.
   */
  _destroyOpenEditors() {
    for (const name of Object.keys(this.editors ?? {})) {
      try {
        this._destroyEditor(name);
      } catch (err) {
        // A failed teardown must never block close(); the user clicked ×.
        console.error(`starwarsffg | failed to destroy editor "${name}" on close`, err);
      }
    }
  }

  _destroyEditor(name, { keepEngineClass = false } = {}) {
    const state = this.editors[name];
    if (!state) return;
    try { state.instance?.destroy(); } catch (_e) { /* already torn down */ }
    if (!keepEngineClass) state.container?.classList.remove("editor-active", "prosemirror");
    // Restore the edit button (hidden in _activateEditor). Harmless if this is
    // the now-detached pre-re-render button; required if teardown happens
    // without a re-render so the button doesn't stay hidden.
    if (state.button) state.button.style.display = "";
    // Keep a null-instance placeholder rather than dropping the record: the
    // field must stay registered with FormDataExtended even while closed, or the
    // next submit writes the rendered markup back into it (see
    // _registerEditorField). V1 did the same -- saveEditor nulled `instance` and
    // kept the entry.
    state.instance = null;
    state.active = false;
    state._saving = false;
  }

  /**
   * Locate the live `[data-edit="<attr>"]` node in the currently mounted form.
   *
   * A FilePicker callback fires an arbitrary amount of time after the click that opened it, and
   * the V2 render pipeline replaces the form's innerHTML wholesale, so the element captured at
   * click time is frequently detached by then (any submit-on-change edit, the post-update
   * `render(true)` in ItemHelpers.itemUpdate, or another client's update all re-render the sheet).
   * Writing to a detached node is invisible AND worse than invisible: the submit that follows
   * rebuilds its payload with FormDataExtended, which reads `img[data-edit]` out of the LIVE form
   * and therefore hands back the *old* src -- so the chosen image was silently written back to
   * what it already was. Re-resolving here means the pick lands on the node that is actually on
   * screen and in the form being serialized.
   *
   * Matching is done by iterating rather than by building an attribute selector so that attribute
   * values containing quotes or dots (`prototypeToken.texture.src`) need no escaping.
   *
   * @param {string} attr        The `data-edit` value to find.
   * @param {HTMLElement} fallback  The element captured at click time, returned if no live node matches.
   * @returns {HTMLElement}
   */
  _resolveLiveEditTarget(attr, fallback) {
    const form = this.form;
    if (!form) return fallback;
    for (const el of form.querySelectorAll("[data-edit]")) {
      if (el.dataset.edit === attr) return el;
    }
    return fallback;
  }

  async _onEditImage(event) {
    event.preventDefault();
    const target = event.currentTarget;
    const attr = target.dataset.edit;
    const current = foundry.utils.getProperty(this.document._source, attr);
    const fp = new foundry.applications.apps.FilePicker.implementation({
      current,
      type: "image",
      callback: async (path) => {
        if (!this.options.submitOnChange) {
          // This sheet saves explicitly; leave the choice in the DOM for the user's own save.
          this._resolveLiveEditTarget(attr, target).src = path;
          return;
        }
        // The sheet can also be closed outright while the picker is open, taking the form (and
        // therefore the whole submit path) with it. `attr` is a document path by construction --
        // it is what `current` was read from above -- so write it straight to the document rather
        // than dropping the user's choice on the floor.
        if (!this.form) {
          if (this.isEditable) await this.document.update({ [attr]: path });
          return;
        }
        this._resolveLiveEditTarget(attr, target).src = path;
        // Awaited so a picker callback cannot interleave with a later submit, and rendered so
        // the displayed image is re-derived from the stored document rather than trusting the
        // direct DOM write above to be the last word.
        await this._onSubmit(new Event("submit", { cancelable: true }), { render: true });
      },
      position: {
        top: this.position.top + 40,
        left: this.position.left + 10,
      },
    });
    return fp.browse();
  }

  _activateFilePicker(event) {
    event.preventDefault();
    const button = event.currentTarget;
    const field = button.dataset.target;
    const fp = new foundry.applications.apps.FilePicker.implementation({
      type: button.dataset.type ?? "image",
      current: this.form?.elements[field]?.value,
      callback: async (path) => {
        // Same staleness trap as _onEditImage: re-read the input off the live form instead of
        // holding the one captured when the button was clicked.
        const input = this.form?.elements[field];
        if (input) input.value = path;
        if (this.options.submitOnChange) {
          await this._onSubmit(new Event("submit", { cancelable: true }), { render: true });
        }
      },
      position: {
        top: this.position.top + 40,
        left: this.position.left + 10,
      },
    });
    return fp.browse();
  }

  _onChangeInput(event) {
    // The change listener is bound to the form, so event.currentTarget is the
    // form itself -- never an editor. Guard on the actual changed element.
    const input = event.target;
    if (input?.closest?.(".editor.prosemirror, .editor.tinymce")) return;
    // V14's <secret-block> signals a Reveal/Hide click by dispatching a bubbling
    // `change` event, which lands on this form-level listener. It is not a field
    // edit: let _onRevealSecret own the write instead of firing a redundant
    // whole-sheet submit + re-render behind it.
    if (input?.closest?.("secret-block")) return;

    if (input?.type === "color" && input.dataset.edit && this.form?.elements[input.dataset.edit]) {
      this.form.elements[input.dataset.edit].value = input.value;
    } else if (input?.type === "range") {
      const field = input.parentElement?.querySelector(".range-value");
      if (field) {
        if (field.tagName === "INPUT") field.value = input.value;
        else field.innerHTML = input.value;
      }
    }

    // Re-render after a change-driven submit, matching V1: FormApplication's
    // `_updateObject` called `document.update()` with render defaulting to true,
    // so editing any field refreshed everything derived from it. The V2 port
    // defaults `render` to false, which left manually typed values updating the
    // stored data but not the display - e.g. typing a wounds/strain value did
    // not move the damage track (getData computes `vitalTracks`) or update a
    // minion group's derived numbers, while the +/- steppers did because they
    // call `actor.update()` directly, where render defaults to true.
    //
    // `change` fires on commit (blur / enter), not per keystroke, so this is one
    // render per edit. Scroll position and the active tab are preserved across
    // re-renders by _preRender / the active-tab cache.
    if (this.options.submitOnChange) return this._onSubmit(event, { render: true });
  }

  /**
   * Toggle a `<section class="secret">` block embedded in a legacy `{{editor}}` field.
   *
   * V13 resolved the owning document field from the secret's nearest `[data-edit]`
   * ancestor -- exactly what the `{{editor}}` helper emits
   * (`.editor-content[data-edit="system.biography"]`), so the Reveal button worked
   * out of the box. V14 rebuilt this path around the `<prose-mirror name="...">`
   * custom element: `DocumentSheetV2#_onRevealSecret` reads
   * `event.target.closest("prose-mirror")?.name` and returns silently when there is
   * none. No FFG template uses `<prose-mirror>`, so on V14 every Reveal button
   * rendered by `<secret-block>` (biography, notes, item descriptions) was inert --
   * no error, just nothing.
   *
   * Resolve the field name from `[data-edit]` first and fall back to core's
   * `<prose-mirror>` lookup, so both markup styles work on either generation.
   */
  _onRevealSecret(event) {
    const block = event.target;
    if (typeof block?.toggleRevealed !== "function") return super._onRevealSecret?.(event);
    const name = block.closest("[data-edit]")?.dataset?.edit ?? block.closest("prose-mirror")?.name;
    if (!name) return super._onRevealSecret?.(event);
    if (!this.document.isOwner) return;
    const content = foundry.utils.getProperty(this.document, name);
    if (typeof content !== "string") return;
    return this.document.update({ [name]: block.toggleRevealed(content) });
  }

  async _onSubmit(event, options = {}) {
    let { updateData = null, preventClose = false, render = false } = options;
    event?.preventDefault?.();
    if (!this.form || !this.isEditable) return false;

    // Coalesce concurrent submits. The previous `this._submitting` early-
    // return dropped a change that arrived mid-flight -- exactly the spec-tree
    // multi-click checkbox bug. Instead, record the pending request and return
    // the in-flight promise so callers (close / _saveEditor) still wait for the
    // flushed submit before tearing down DOM.
    if (this._submitting) {
      this._submitPending = { updateData, preventClose, render };
      return this._submitInFlight;
    }

    this._submitting = true;
    let formData;
    let currentRender = render;
    let currentPreventClose = preventClose;

    let resolveFlush;
    let rejectFlush;
    this._submitInFlight = new Promise((res, rej) => { resolveFlush = res; rejectFlush = rej; });

    let iter = 0;
    try {
      do {
        if (iter++ > 8) {
          console.warn("starwarsffg | _onSubmit coalesce loop exceeded 8 iterations; bailing");
          break;
        }
        this._submitPending = null;
        formData = this._getSubmitData(updateData);
        await this._updateObject(event, formData, { render: currentRender });
        // A pending submit registered while we awaited carries its intent
        // forward: render: true wins, preventClose: false wins.
        if (this._submitPending) {
          if (this._submitPending.render) currentRender = true;
          if (!this._submitPending.preventClose) currentPreventClose = false;
          updateData = this._submitPending.updateData ?? updateData;
        }
      } while (this._submitPending);

      if (this.options.closeOnSubmit && !currentPreventClose) {
        await this.close({ submit: false, force: true });
      }
      resolveFlush(formData);
      return formData;
    } catch (err) {
      rejectFlush(err);
      throw err;
    } finally {
      this._submitting = false;
      this._submitInFlight = null;
    }
  }

  /**
   * Programmatic submit, routed through the manual `_onSubmit` pipeline.
   *
   * `ApplicationV2#submit` throws unless `options.form.handler` is set, and this base neuters
   * that handler. Core still calls `sheet.submit()` on any rendered sheet - notably
   * `ClientDocument#sortRelative` (dragging an actor/item into another sidebar folder) passes
   * the new `folder`/`sort` as `updateData` - so the drop threw and the move was lost.
   * @param {object} [submitOptions]
   * @param {object} [submitOptions.updateData]  Extra data merged over the form data
   */
  async submit(submitOptions = {}) {
    const { updateData = null, preventClose = true, render = true } = submitOptions;
    if (this.form && this.isEditable) return this._onSubmit(null, { updateData, preventClose, render });
    // Nothing to flush from the form, but the caller's own changes must still land.
    if (updateData) return this.document.update(updateData);
  }

  _getSubmitData(updateData = {}) {
    if (!this.form) throw new Error("The sheet has no registered form element.");
    const fd = new foundry.applications.ux.FormDataExtended(this.form, { editors: this.editors });
    let data = fd.object;
    if (updateData) data = foundry.utils.mergeObject(data, updateData, { inplace: false });
    return foundry.utils.flattenObject(data);
  }

  async _updateObject(_event, formData, { render = false } = {}) {
    return this.document.update(formData, { render });
  }

  /**
   * Add/remove a source-book reference in `system.metadata.sources`. Shared by
   * item and actor sheets (this.object is the document either way).
   * @param event
   */
  async _handleSourceControl(event) {
    event.preventDefault();
    event.stopPropagation();
    const action = $(event.currentTarget).data("action");
    const sourceIndex = $(event.currentTarget).data("index");
    if (action === "add") {
      // Single-instance guard: a second click on `+` while an Add Source dialog
      // is open focuses it instead of stacking another. Sync flag set before any
      // async hop so a fast double-click can't slip through.
      if (this._addSourceDialogOpen) {
        this._addSourceDialog?.bringToFront?.();
        return;
      }
      this._addSourceDialogOpen = true;
      const addSource = new DialogV2({
        window: { title: game.i18n.localize("SWFFG.Meta.Sources.AddSource.Title") },
        classes: ["starwarsffg-dialog", "ffg-meta-dialog"],
        content: `
          <div class="ffg-meta-form">
            <label for="book">${game.i18n.localize("SWFFG.Meta.Sources.AddSource.Book")} :</label>
            <input type="text" id="book" name="book" value="Force and Destiny Core Rulebook" autofocus>
            <label for="page">${game.i18n.localize("SWFFG.Meta.Sources.AddSource.Page")}:</label>
            <input type="number" id="page" name="page" value="0">
          </div>
        `,
        buttons: [
          {
            action: "submit",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.Meta.Sources.AddSource.Submit"),
            default: true,
            callback: async (event, button, dialog) => {
              const bookName = dialog.element.querySelector("#book").value;
              const pageNum = dialog.element.querySelector("#page").value;
              await this.object.update({"system.metadata.sources": [...this.object.system.metadata.sources, `${bookName} pg. ${pageNum}`]});
            },
          },
          {
            action: "cancel",
            icon: "fas fa-x",
            label: game.i18n.localize("SWFFG.Meta.Sources.AddSource.Cancel"),
          },
        ],
      });
      const releaseSourceLock = () => {
        this._addSourceDialogOpen = false;
        if (this._addSourceDialog === addSource) this._addSourceDialog = null;
      };
      this._addSourceDialog = addSource;
      // Release the lock on any close path (submit, cancel, X, Esc all fire close).
      addSource.addEventListener("close", releaseSourceLock, { once: true });
      addSource.render({ force: true });
      // V13 dialogs sometimes render behind the parent sheet; force to front next paint.
      requestAnimationFrame(() => addSource.bringToFront?.());
    } else if (action === "remove") {
      const sources = foundry.utils.deepClone(this.object.system.metadata.sources);
      sources.splice(sourceIndex, 1);
      await this.object.update({"system.metadata.sources": sources});
      // Only render after a structural change; rendering on "add" too (before the
      // dialog submits) re-runs setPosition and snaps the window to default size.
      this.render(true);
    }
  }

  /**
   * Add/remove a free-text tag in `system.metadata.tags`. Shared by item and
   * actor sheets.
   * @param event
   */
  async _handleTagControl(event) {
    event.preventDefault();
    event.stopPropagation();
    const action = $(event.currentTarget).data("action");
    const tagIndex = $(event.currentTarget).data("index");
    if (action === "add") {
      if (this._addTagDialogOpen) {
        this._addTagDialog?.bringToFront?.();
        return;
      }
      this._addTagDialogOpen = true;
      const addTag = new DialogV2({
        window: { title: game.i18n.localize("SWFFG.Meta.Tags.AddTag.Title") },
        classes: ["starwarsffg-dialog", "ffg-meta-dialog"],
        content: `
          <div class="ffg-meta-form">
            <label for="tag">${game.i18n.localize("SWFFG.Meta.Tags.AddTag.Tag")} :</label>
            <input type="text" id="tag" name="tag" value="" autofocus>
          </div>
        `,
        buttons: [
          {
            action: "submit",
            icon: "fas fa-check",
            label: game.i18n.localize("SWFFG.Meta.Tags.AddTag.Submit"),
            default: true,
            callback: async (event, button, dialog) => {
              const tag = dialog.element.querySelector("#tag").value;
              const updatedTags = this.object.system.metadata.tags || [];
              updatedTags.push(tag);
              await this.object.update({"system.metadata.tags": updatedTags});
            },
          },
          {
            action: "cancel",
            icon: "fas fa-x",
            label: game.i18n.localize("SWFFG.Meta.Tags.AddTag.Cancel"),
          },
        ],
      });
      const releaseTagLock = () => {
        this._addTagDialogOpen = false;
        if (this._addTagDialog === addTag) this._addTagDialog = null;
      };
      this._addTagDialog = addTag;
      addTag.addEventListener("close", releaseTagLock, { once: true });
      addTag.render({ force: true });
      requestAnimationFrame(() => addTag.bringToFront?.());
    } else if (action === "remove") {
      const tags = foundry.utils.deepClone(this.object.system.metadata.tags);
      tags.splice(tagIndex, 1);
      await this.object.update({"system.metadata.tags": tags});
      this.render(true);
    }
  }

  /** Minimum popout-editor window height; actor sheets override to a smaller floor. */
  get _popoutEditorMinHeight() { return 400; }

  _onPopoutEditor(event) {
    event.preventDefault();
    const a = event.currentTarget.parentElement;
    const label = a.dataset.label;
    const key = a.dataset.target;

    const parent = $(a.parentElement);
    const parentPosition = $(parent).offset();

    const floor = this._popoutEditorMinHeight;
    const windowHeight = parseInt($(parent).height(), 10) + 100 < floor ? floor : parseInt($(parent).height(), 10) + 100;
    const windowWidth = parseInt($(parent).width(), 10) < 320 ? 320 : parseInt($(parent).width(), 10);
    const windowLeft = parseInt(parentPosition.left, 10);
    const windowTop = parseInt(parentPosition.top, 10);

    const title = a.dataset.label ? `Editor for ${this.object.name}: ${label}` : `Editor for ${this.object.name}`;

    new PopoutEditor(this.object, {
      name: key,
      title: title,
      height: windowHeight,
      width: windowWidth,
      left: windowLeft,
      top: windowTop,
    }).render(true);
  }

  _canDragStart(_selector) {
    return this.isEditable;
  }

  _canDragDrop(_selector) {
    return this.isEditable;
  }

  _onDragStart(_event) {}

  _onDragOver(_event) {}

  async _onDrop(_event) {}
}

/**
 * Install the legacy header-button bridge on every registered sheet class, once, at `ready`.
 *
 * Installed EARLY on purpose. Modules wrap `_getHeaderControls` from their own `ready` or first
 * render, so wrapping before them puts this innermost -- their wrappers then see the entries this
 * bridge contributes and can filter them. The reverse order is what left the financial bridge's
 * wallet toggle unable to take effect: it removed the entry, and this bridge added it back
 * afterwards.
 */
Hooks.once("ready", () => {
  for (const config of [CONFIG.Actor, CONFIG.Item]) {
    for (const entries of Object.values(config?.sheetClasses ?? {})) {
      for (const entry of Object.values(entries ?? {})) {
        try {
          FFGDocumentSheet.installLegacyHeaderButtonBridge(entry?.cls?.prototype);
        } catch (err) {
          CONFIG.logger?.warn?.("Could not install the legacy header button bridge", err);
        }
      }
    }
  }
});
