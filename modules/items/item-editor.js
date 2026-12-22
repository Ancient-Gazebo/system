import { AE_MODES } from "../config/ffg-active-effect-modes.js";
import ItemHelpers from "../helpers/item-helpers.js";
import ModifierHelpers from "../helpers/modifiers.js";
import { FFGFormApplication } from "../apps/ffg-form-application.js";
import { normalizeOggDudeBreaks } from "../helpers/oggdude-markup.js";

/**
 * mergeObject option that APPLIES `-=key` deletion markers. V12+ defaults it
 * off, and V14 renamed the option from `performDeletions` to `applyOperators`
 * (the old name warns, and is removed in V16).
 *
 * Evaluated lazily, per call: `game` is not populated while ES modules are
 * being imported, so reading `game.release` at module scope would throw during
 * system init.
 */
function mergeApplyDeletions() {
  return game.release?.generation >= 14 ? { applyOperators: true } : { performDeletions: true };
}

/**
 * The stored index each submitted modification row was rendered from, in the order
 * ItemHelpers.explodeFormData collapses the rows into `system.itemmodifier`.
 * ffg-modification.html names a row's inputs `system.itemmodifier[<index>]...`; a row added since
 * the last render has no index yet (`[]`) and maps to `undefined`. Deleting a row leaves a gap in
 * the indices, so a row's position alone does not identify its stored entry.
 * @param {object} flatFormData the flat submit data, before explodeFormData
 * @returns {Array<number|undefined>}
 */
function modificationRowIndices(flatFormData) {
  const rows = new Map();
  for (const key of Object.keys(flatFormData ?? {})) {
    const index = /^system\.itemmodifier\[(\d*)\]/.exec(key)?.[1];
    if ((index !== undefined) && !rows.has(index)) rows.set(index, (index === "") ? undefined : Number(index));
  }
  return [...rows.values()];
}

/**
 * Rebuild an attachment's modifications from the editor's submitted rows.
 *
 * A row only has inputs for a modification's name, description, installed and show-in-qualities
 * flags, rank and modifier rows, and the collapsed rows used to REPLACE `system.itemmodifier`
 * outright. So every save stripped each modification to those fields, losing its `_id`, `type`,
 * `img` and `system.type`. A modification with no modifier rows lost `system.attributes`
 * altogether, and the qualities list's editor then threw on it. Each row is now merged over the
 * stored entry it was rendered from. The rows stay authoritative for the modifiers, so a modifier
 * row deleted in the editor does not survive the merge.
 * @param {object[]} stored the attachment's stored `system.itemmodifier`
 * @param {object[]} rows the submitted `system.itemmodifier`, as collapsed by explodeFormData
 * @param {Array<number|undefined>} indices from {@link modificationRowIndices}
 * @returns {object[]}
 */
function mergeModificationRows(stored, rows, indices) {
  return (rows ?? []).map((row, i) => {
    const source = Number.isInteger(indices[i]) ? stored?.[indices[i]] : undefined;
    const merged = foundry.utils.mergeObject(
      source ? foundry.utils.deepClone(source) : { _id: foundry.utils.randomID() },
      row,
    );
    merged.type ??= "itemmodifier";
    merged.system ??= {};
    merged.system.attributes = row?.system?.attributes ?? {};
    return merged;
  });
}

export class itemEditor extends FFGFormApplication {
  /*
  Known issues:
    - Modification descriptions are rendered in an input field, not a rich text editor. I can't figure out how to get them to work in RTEs
    - Qualities added from an attachment do not get totaled if they are also already present on the weapon (e.g. a weapon with Pierce 2 and an attachment which adds Pierce 1)
  */
  constructor(data) {
    super();
    this.data = data;
    // Detach the edited entry from the parent document's `_source`.
    // `system.itemmodifier` / `system.itemattachment` are ArrayField(AnyField), and
    // AnyField#initialize returns the source value BY REFERENCE -- so the entry the
    // sheet handed us is literally `sourceObject._source.system.<type>[i]`. Editing it
    // in place mutates `_source` ahead of the write, and Foundry's update diff
    // (ArrayField#_updateDiff compares each element against `_source`) then sees no
    // change: the update is dropped, so nothing is persisted and no sheet re-renders.
    // It also leaked `enrichedDescription` (added by _enrichData) into stored data.
    this.data.clickedObject = foundry.utils.deepClone(data.clickedObject);
    // Inline {{editor}} state, keyed by field name. FormDataExtended reads live
    // ProseMirror content from these on submit (see _getSubmitData).
    this.editors = {};
    // appId mirrors the V1 field some handlers still reference.
    this.appId = this.id;
    // The header title is dynamic (current + parent item). Set it up front so
    // it is available before the frame header renders; _prepareContext refreshes
    // it on re-render.
    this._title = game.i18n.format("SWFFG.Items.Popout.Title", {
      currentItem: data.clickedObject.name,
      parentItem: data.sourceObject.name,
    });
    // (Codex skin detection removed - this fork does not ship the Codex sheets.)
    this._cdx = false;
  }

  static DEFAULT_OPTIONS = {
    classes: ["starwarsffg", "flat_editor"],
    tag: "div",
    window: {
      title: "Embedded Item Editor",
      contentTag: "form",
      resizable: true,
    },
    position: {
      width: 520,
      height: 600,
    },
    form: {
      submitOnChange: true,
      closeOnSubmit: false,
    },
    submitOnClose: true,
  };

  static PARTS = {
    content: { root: true, template: "" },
  };

  /**
   * Render the type-specific template (ffg-embedded-<type>.html) as the root
   * part, preserving the tab body's scroll position across re-renders.
   *
   * `.content` is the scrolling element (see the .flat_editor block in the
   * stylesheets); the previous `.modification_container` never scrolled, so a
   * submit-on-change re-render mid-edit jumped a long modifications list back
   * to the top.
   * @override
   */
  _configureRenderParts(_options) {
    return {
      content: {
        root: true,
        template: this.template,
        scrollable: [".content"],
      },
    };
  }

  /** @override */
  get title() {
    return this._title ?? game.i18n.localize(this.options.window.title);
  }

  /** @override */
  get template() {
    const path = "systems/starwarsffg/templates/items/dialogs";
    return `${path}/ffg-embedded-${this.data.clickedObject.type}.html`;
  }

  /** @override */
  async _prepareContext(_options) {
    // refresh the dynamic title on (re-)render
    this._title = game.i18n.format("SWFFG.Items.Popout.Title", {currentItem: this.data.clickedObject.name, parentItem: this.data.sourceObject.name});
    const data = await this._enrichData();
    let modifierChoices = CONFIG.FFG.allowableModifierChoices;

    // add in custom skills from the actor, if present
    if (this.data.sourceObject?.actor?.system?.skills) {
      const updatedChoices = foundry.utils.deepClone(modifierChoices);
      for (const modifierChoice of Object.keys(modifierChoices).filter(i => i.indexOf("Skill") >= 0)) {
        updatedChoices[modifierChoice] = this.data.sourceObject?.actor?.system?.skills;
      }
      modifierChoices = updatedChoices;
    }

    return {
      modifierTypes: CONFIG.FFG.allowableModifierTypes,
      modifierChoices: modifierChoices,
      data: data,
    };
  }

  /**
   * retrieves data and converts rich text editor fields into the enriched version. this results in things like dice displaying
   * @returns {Promise<*>}
   * @private
   */
  async _enrichData() {
    let enriched = this.data;
    const co = enriched.clickedObject;
    if (co?.system?.description !== undefined) {
      co.system.enrichedDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(normalizeOggDudeBreaks(co.system.description));
      for (let modification of co.system.itemmodifier ?? []) {
        modification.system.enrichedDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(normalizeOggDudeBreaks(modification.system.description));
      }
    } else if (co?.description !== undefined) {
      // Force-power / signature upgrades (and specialization talents) carry the
      // description directly on the object, not under .system.
      co.enrichedDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(normalizeOggDudeBreaks(co.description));
    }
    return enriched;
  }

  /** @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    // ApplicationV2 writes the frame title on the first render only (a later render updates it
    // only when handed `window.title`), so a rename never reached the header. _prepareContext has
    // just refreshed `_title` from the saved name.
    if (this.window?.title) this.window.title.textContent = this.title;
    this._setupTabs();
    this._activateListeners($(this.form));
    this._activateEditors();
  }

  /**
   * Snapshot any open editor before this re-render detaches its DOM. This window
   * submits on change, so a re-render lands on every field edit -- without this,
   * touching any other control while the description editor is open threw the
   * in-progress text away. @override
   */
  async _preRender(context, options) {
    await super._preRender(context, options);
    const pending = this._pendingEditors ?? new Map();
    for (const [name, state] of Object.entries(this.editors ?? {})) {
      const view = state?.instance?.view;
      if (state?._saving || !view?.dom?.isConnected) continue;
      try {
        pending.set(name, ProseMirror.dom.serializeString(view.state.doc.content));
      } catch (err) {
        CONFIG.logger?.warn?.("starwarsffg | failed to capture open editor content", err);
      }
    }
    this._pendingEditors = pending.size ? pending : null;
  }

  /* ---- Inline {{editor}} (ProseMirror) support ----
     FFGFormApplication half-wired this (it has the `.editor.prosemirror` change
     guard) but never activated the editors or fed them to FormDataExtended.
     Mirrors FFGDocumentSheet, but the field source is the embedded clickedObject
     and the save flows through the form (_onSubmit -> _updateObject -> write-back)
     rather than a document update. */

  /** @override — feed live editor content into the submitted form data. */
  _getSubmitData(updateData = {}) {
    if (!this.form) throw new Error("The form application has no registered form element.");
    const fd = new foundry.applications.ux.FormDataExtended(this.form, { editors: this.editors });
    let data = fd.object;
    if (updateData) data = foundry.utils.mergeObject(data, updateData, { inplace: false });
    return foundry.utils.flattenObject(data);
  }

  /** Bind each {{editor}} Edit button to mount a ProseMirror editor inline. */
  _activateEditors() {
    const root = this.element;
    if (!root) return;
    for (const content of root.querySelectorAll(".editor-content[data-edit]")) {
      const name = content.dataset.edit;
      if (!name) continue;
      const containerEl = content.closest(".editor");
      const button = containerEl?.querySelector(".editor-edit");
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
   * Register every {{editor}} field on every render, open or not.
   *
   * FormDataExtended writes a `[data-edit]` element's innerHTML back into the
   * field for any name missing from `editors` (`#processEditableHTML`), and that
   * div holds the ENRICHED description -- so with this window submitting on
   * change, renaming a modification (or touching any other control) rewrote
   * `system.description` with its own rendering. A null-instance placeholder
   * suppresses that, exactly as V1 FormApplication did. It also clears out
   * entries orphaned by a re-render, which otherwise made the Edit button dead
   * and kept feeding the orphan's stale text back into the field.
   */
  _registerEditorField(name, contentEl, containerEl, buttonEl) {
    const existing = this.editors[name];
    if (existing?.instance?.view?.dom?.isConnected) return;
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

  /** Re-open editors captured in `_preRender` against the freshly rendered DOM. */
  _restoreOpenEditors() {
    const pending = this._pendingEditors;
    if (!pending?.size) return;
    for (const [name, content] of [...pending]) {
      const state = this.editors[name];
      if (!state || state.instance) continue;
      this._activateEditor(name, state.content, state.container, state.button, content)
        .then(() => {
          if (this.editors[name]?.instance) this._pendingEditors?.delete(name);
        })
        .catch((err) => CONFIG.logger?.warn?.("starwarsffg | failed to re-open editor", err));
    }
  }

  async _activateEditor(name, contentEl, containerEl, buttonEl, initialContent) {
    // The DOM check matters: a re-render detaches the view without destroying it,
    // and treating that corpse as "open" is what bricked the Edit button.
    if (this.editors[name]?.instance?.view?.dom?.isConnected) return;
    if (this.editors[name]) this._destroyEditor(name);
    if (!contentEl?.isConnected) return;
    const initial = initialContent ?? foundry.utils.getProperty(this.data.clickedObject, name) ?? "";
    const { ProseMirrorEditor } = foundry.applications.ux;
    // Register the FormDataExtended-compatible entry BEFORE create() resolves so
    // a submit-on-change mid-mount still serializes this editor.
    const state = this.editors[name] = {
      instance: null,
      options: { engine: "prosemirror", target: name, button: true, owner: this.isEditable },
      active: true,
      button: buttonEl,
      container: containerEl,
      content: contentEl,
    };
    // Engine classes before the mount, not after: core scopes the menu's sizing
    // variables and layout to `.prosemirror`, and ProseMirrorMenu caches its
    // button widths as soon as it is built. See FFGDocumentSheet._activateEditor.
    containerEl?.classList.add("editor-active", "prosemirror");

    let editor;
    try {
      editor = await ProseMirrorEditor.create(contentEl, initial, {
        // sourceObject (the host item) is a real Document — used for relative link
        // resolution only; the actual save goes through the form, not this doc.
        document: this.data.sourceObject,
        fieldName: name,
        relativeLinks: true,
        plugins: {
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
    // A re-render during the await already replaced this record (and the DOM we
    // mounted into): drop the stillborn editor instead of publishing it.
    if (this.editors[name] !== state || !contentEl.isConnected) {
      try { editor.destroy(); } catch (_e) { /* nothing mounted */ }
      containerEl?.classList.remove("editor-active", "prosemirror");
      return;
    }
    state.instance = editor;
    if (buttonEl) buttonEl.style.display = "none";
  }

  async _saveEditor(name, { remove = true } = {}) {
    const state = this.editors[name];
    if (!state?.instance?.view || state._saving) return;
    state._saving = true;
    // Committing to the object: nothing left to re-open after the render.
    this._pendingEditors?.delete(name);
    try {
      // _onSubmit reads the form via our _getSubmitData (which serializes the
      // live editor) and routes through _updateObject -> embedded write-back.
      await this._onSubmit(new Event("submit", { cancelable: true }));
    } finally {
      // keepEngineClass: see FFGDocumentSheet#_saveEditor -- stripping
      // `.prosemirror` before the render un-styles the leftover toolbar.
      if (remove) this._destroyEditor(name, { keepEngineClass: true });
      else state._saving = false;
      // Awaited: until the render lands, the form still holds the torn-down
      // editor's markup, and a submit in that window would capture it.
      await this.render(true);
    }
  }

  _destroyEditor(name, { keepEngineClass = false } = {}) {
    const state = this.editors[name];
    if (!state) return;
    try { state.instance?.destroy(); } catch (_e) { /* already torn down */ }
    if (!keepEngineClass) state.container?.classList.remove("editor-active", "prosemirror");
    if (state.button) state.button.style.display = "";
    // Keep a null-instance placeholder rather than dropping the record, so the
    // field stays shielded from the innerHTML write-back while it is closed.
    state.instance = null;
    state.active = false;
    state._saving = false;
  }

  /** Bind the BASICS / BASE MODS tab navigation, remembering the active tab. */
  _setupTabs() {
    if (!this.element) return;
    new foundry.applications.ux.Tabs({
      navSelector: ".tabs",
      contentSelector: ".content",
      initial: this._activeTab ?? "tab1",
      callback: (_event, _tabs, active) => { this._activeTab = active; },
    }).bind(this.element);
  }

  _activateListeners(html) {
    html.find('[name="system.type"]').on("change", this._updateType.bind(this));
    html.find(".flat_editor.dropdown").on("change", this._updateDropdown.bind(this));
    html.find(".flat_editor.add-mod").on("click", this._modControl.bind(this));
    html.find(".flat_editor.add-modification").on("click", this._modificationControl.bind(this));

    // allow drag-and-dropping mods if this is an attachment
    if (this.data.clickedObject.type === "itemattachment") {
      const dragDrop = new foundry.applications.ux.DragDrop({
        dragSelector: ".item",
        dropSelector: ".starwarsffg.flat_editor",
        permissions: { dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this) },
        callbacks: { drop: this.onDropMod.bind(this) },
      });
      dragDrop.bind(this.element);
    }
  }

  /** DragDrop permission hooks. itemEditor extends FFGFormApplication (not the
   *  sheet classes that define these), so without them `this._canDragStart.bind`
   *  on the attachment DragDrop above throws a TypeError — which aborted
   *  _onRender and left the attachment editor window un-draggable (qualities,
   *  which skip the DragDrop, were unaffected). */
  _canDragStart(_selector) { return true; }
  _canDragDrop(_selector) { return true; }

  async onDropMod(event) {
    CONFIG.logger.debug("caught mod drag-and-drop");
    if (this.data.clickedObject.type !== "itemattachment") {
      ui.notifications.info("You can only drag-and-drop mods onto attachments.");
      return;
    }

    let data;
    const specialization = this.object;
    const li = event.currentTarget;
    const talentId = $(li).attr("id");

    try {
      data = JSON.parse(event.dataTransfer.getData("text/plain"));
      if (data.type !== "Item") return;
    } catch (err) {
      return false;
    }

    const droppedObject = await fromUuid(data.uuid);
    if (droppedObject?.type !== "itemmodifier") return;

    // if it's an attachment, locate the attachment to update
    let updateData;
    if (this.data.clickedObject.type === "itemattachment") {
      // Deep clone: the live array's entries alias `sourceObject._source`, and mutating
      // those in place makes the update below diff to nothing (see the constructor).
      updateData = foundry.utils.deepClone(this.data.sourceObject.system.itemattachment);
      for (let attachment of updateData) {
        if (attachment._id === this.data.clickedObject._id) {
          if (!Array.isArray(attachment.system.itemmodifier)) attachment.system.itemmodifier = [];
          attachment.system.itemmodifier.push(droppedObject.toObject());
          // update the local object so we can see the update in the editor
          this.data.clickedObject = attachment;
        }
      }
      await this.data.sourceObject.update({system: {itemattachment: updateData}});
      this.render(true);
    }
  }

  /**
   * Controls creating, deleting, or modifying mods (which contain modifiers)
   * @param event
   */
  async _modControl(event) {
    // The control is an <a data-action="create|delete">; stop the click here so
    // it doesn't bubble to ApplicationV2's [data-action] dispatcher / the form,
    // which (on delete) was closing the editor window.
    event.preventDefault();
    event.stopPropagation();
    let action = event.currentTarget.getAttribute('data-action');
    if (action === 'create') {
      const nk = new Date().getTime();
      const modifierTypes = CONFIG.FFG.allowableModifierTypes;
      const modifierChoices = CONFIG.FFG.allowableModifierChoices;
      const modificationId = $(event.currentTarget).data("modification-id");
      let direct = this.data.clickedObject.type !== "itemattachment";
      if (modificationId === undefined) {
        // we aren't adding it to a modification, so this is true
        direct = true;
      }

      CONFIG.logger.debug(`caught creating a new mod on an attachment. data: ${modificationId}, ${direct}`);
      CONFIG.logger.debug(modifierTypes);
      CONFIG.logger.debug(modifierChoices);
      CONFIG.logger.debug(`expected new modtype is ${Object.keys(modifierTypes)[0]}`);
      CONFIG.logger.debug(`expected new mod mod is ${modifierChoices[Object.keys(modifierTypes)[0]]}`);

      let rendered = await foundry.applications.handlebars.renderTemplate(
        'systems/starwarsffg/templates/items/dialogs/ffg-mod.html',
        {
          modifierTypes: modifierTypes,
          modifierChoices: modifierChoices,
          direct: direct,
          number: modificationId,
          attachmentType: this.data.clickedObject.system.type,
          id: `attr${nk}`,
          attr: {
            modtype: Object.keys(CONFIG.FFG.allowableModifierTypes)[0],
            mod: Object.keys(CONFIG.FFG.allowableModifierChoices[Object.keys(CONFIG.FFG.allowableModifierTypes)[0]])[0],
            value: 1,
          },
        }
      );

      $(event.currentTarget).parent().parent().children(".attributes-list").append(rendered);
      // update the listeners, so we catch events on these new entries
      this._activateListeners($(event.currentTarget).parent().parent().children(".attributes-list"));
      // submit the changes so it gets saved even if the user reloads without closing the editor
      await this._updateObject(undefined, this._getSubmitData());
    } else if (action === 'delete') {
      const modContainer = $(event.currentTarget).parents(".modification_title").find(".attributes-list");
      for (const mod of modContainer.children()) {
        const modId = $(mod).data("attribute");
        const match = this.data.sourceObject.effects.find(i => i.name === modId);
        if (match) {
          CONFIG.logger.debug(`Detected mod present on removed modification, deleting active effect added by ${modId}`);
          await this.data.sourceObject.deleteEmbeddedDocuments("ActiveEffect", [match.id]);
        }
      }
      $(event.currentTarget).parent().remove();
      // submit the changes so it gets saved even if the user reloads without closing the editor
      await this._updateObject(undefined, this._getSubmitData());
    }
  }

  /**
   * Controls creating, deleting, or modifying modifications (which go on attachments)
   * @param event
   */
  async _modificationControl(event) {
    // Stop the <a data-action="delete"> click from bubbling to ApplicationV2's
    // [data-action] dispatcher / the form, which was closing the editor window.
    event.preventDefault();
    event.stopPropagation();
    if(this.actor && !this.data.sourceObject.parent?.verifyEditModeIsNotEnabled()) return;

    let action = event.currentTarget.getAttribute('data-action');
    if (action === 'create') {
      const modTypeChoices = CONFIG.FFG.allowableModifierTypes;
      const modChoices = CONFIG.FFG.allowableModifierChoices;
      let rendered = await foundry.applications.handlebars.renderTemplate(
        'systems/starwarsffg/templates/items/dialogs/ffg-modification.html',
        {
          modTypeChoices: modTypeChoices,
          modChoices: modChoices,
          direct: true,
          mod: {
            name: "New Modification",
            system: {
              description: "Placeholder description",
              active: false,
              rank: 0,
              attribute: {},
            },
          },
        }
      );
      $(event.currentTarget).parent().children('.modification_container').append(rendered);
      // update the listeners, so we catch events on these new entries
      this._activateListeners($(event.currentTarget).parent().children('.modification_container'));
      // submit the changes so it gets saved even if the user reloads without closing the editor
      await this._updateObject(undefined, this._getSubmitData());
    } else if (action === 'delete') {
      const modContainer = $(event.currentTarget).parents(".modification_title").find(".attributes-list");
      for (const mod of modContainer.children()) {
        const modId = $(mod).data("attribute");
        const match = this.data.sourceObject.effects.find(i => i.name === modId);
        if (match) {
          CONFIG.logger.debug(`Detected mod present on removed modification, deleting active effect added by ${modId}`);
          await this.data.sourceObject.deleteEmbeddedDocuments("ActiveEffect", [match.id]);
        }
      }
      $(event.currentTarget).parent().parent().remove();
      // submit the changes so it gets saved even if the user reloads without closing the editor
      await this._updateObject(undefined, this._getSubmitData());
    }
  }

  /**
   * When an attachment or mod type is changed, update the dropdown choices
   * @param event
   * @returns {Promise<void>}
   */
  async _updateType(event) {
    // update our local record of which "attachmentType" we're on so dropdowns render correctly
    this.data.clickedObject.system.type = event.currentTarget.value;
    // iterate over mods and update the modifier to be the first choice of the first modifierType
    // this is done because the selected modifier type changes when the "attachmentType" is changed
    // (a modification saved by the old modifications editor can have no attributes at all)
    for (let mod of Object.keys(this.data.clickedObject.system.attributes ?? {})) {
      this.data.clickedObject.system.attributes[mod].modtype = Object.values(CONFIG.FFG.allowableModifierTypes[event.currentTarget.value])[0].value;
      this.data.clickedObject.system.attributes[mod].mod = Object.values(CONFIG.FFG.allowableModifierTypes[Object.values(CONFIG.FFG.allowableModifierTypes[event.currentTarget.value])[0].value])[0].value;
    }

    // if the item is an attachment, we also need to update mods on modifications
    if (this.data.clickedObject.type === "itemattachment") {
      for (let modifier of Object.keys(this.data.clickedObject.system.itemmodifier)) {
        // modifiers sometimes don't have the attributes in them...
        if (Object.keys(this.data.clickedObject.system.itemmodifier[modifier].system).includes("attributes")) {
          for (let mod of Object.keys(this.data.clickedObject.system.itemmodifier[modifier].system.attributes)) {
            this.data.clickedObject.system.itemmodifier[modifier].system.attributes[mod].modtype = Object.values(CONFIG.FFG.allowableModifierTypes[event.currentTarget.value])[0].value;
            this.data.clickedObject.system.itemmodifier[modifier].system.attributes[mod].mod = Object.values(CONFIG.FFG.allowableModifierTypes[Object.values(CONFIG.FFG.allowableModifierTypes[event.currentTarget.value])[0].value])[0].value;
          }
        }
      }
    }

    // re-render the form so we see the updated dropdown selections/options
    this.render(true);
  }

  /**
   * Updates the modifier 2nd level selector when the 1st level is updated
   * @param event "change" event
   */
  async _updateDropdown(event) {
    // TODO: I think the handlebars select helper can be used here, basically to remove most of this function
    let new_value = event.currentTarget.value;
    let dropdown = event.currentTarget.getAttribute('data-type');

    if (dropdown === 'modtype') {
      let new_html = '';
      let chosen_config = CONFIG.FFG.allowableModifierChoices[new_value];
      Object.keys(chosen_config).forEach(function (choice) {
        new_html += `<option value="${chosen_config[choice]['value']}">${game.i18n.localize(chosen_config[choice]['label'])}</option>`
      });
      $(event.currentTarget).parent().find(".flat_editor.dropdown.mod").html(new_html);

      // swap the value input between checkbox and number based on modtype
      const valueName = event.currentTarget.name.replace(/\.modtype$/, '.value');
      const $valueInput = $(event.currentTarget).parent().find(".modvalue");
      if (new_value === "Career Skill") {
        $valueInput.replaceWith(`<input name="${valueName}" type="checkbox" class="modvalue" data-attr-id="${$valueInput.data('attr-id')}">`);
      } else if ($valueInput.attr('type') === 'checkbox') {
        $valueInput.replaceWith(`<input name="${valueName}" type="number" class="modvalue" value="0" data-attr-id="${$valueInput.data('attr-id')}">`);
      }
    }
  }

  /** @override */
  async _updateObject(event, formData) {
    // read before explodeFormData collapses the rows and drops their indices
    const modificationRows = modificationRowIndices(formData);
    formData = ItemHelpers.explodeFormData(formData);
    const equipped = this.data.sourceObject.system?.equippable?.equipped;

    // removing all itemmodifiers removes them from the form entirely; add them back in as an empty array
    if (!Object.keys(formData.system).includes("itemmodifier")) {
      formData.system.itemmodifier = [];
    }

    // removing all base mods removes them from the form entirely; add back an empty dic (for our deletion keys)
    if (!Object.keys(formData.system).includes("attributes")) {
      formData.system.attributes = {};
    }

    const existingActiveEffects = this.data.sourceObject.getEmbeddedCollection("ActiveEffect");

    // if it's an attachment, locate the attachment to update. Standalone shipattachments
    // take the same path: their editor template has the same attributes/modifications
    // shape, and without this they matched no branch at all and never saved.
    let updateData;
    if ((this.data.clickedObject.type === "itemattachment")
      || (this.data.standalone && (this.data.clickedObject.type === "shipattachment"))) {
      CONFIG.logger.debug(`> Detected item type of ${this.data.clickedObject.type}`);
      // Standalone: the attachment IS the source document (opened from its own sheet's
      // "edit modifications"), so it is not an entry in anyone's `system.itemattachment`
      // -- searching that array found nothing and the edit was silently discarded. Feed
      // the loop the attachment's own source instead; its `_id` matches clickedObject's.
      // Otherwise deep clone (see the constructor): mutating the live entries would
      // pre-apply the change to `_source` and make the update below a no-op.
      updateData = this.data.standalone
        ? [this.data.sourceObject.toObject()]
        : foundry.utils.deepClone(this.data.sourceObject.system.itemattachment);
      for (let attachment of updateData) {
        if (attachment._id === this.data.clickedObject._id) {
          CONFIG.logger.debug(`>> Found relevant attachment: ${attachment.name} / ${attachment.id}, looking for removed keys`);
          // iterate over the mods on the existing attachment and remove them if they are not present in the new data
          for (let modKey of Object.keys(attachment.system.attributes)) {
            if (!Object.keys(formData.system.attributes).includes(modKey)) {
              CONFIG.logger.debug(`>> Detected key ${modKey} was removed, attempting to locate matching active effect`);
              formData.system.attributes[`-=${modKey}`] = null;
              delete attachment.system.attributes[modKey];
              // delete the active effect
              const match = existingActiveEffects.find(i => i.name === modKey);
              if (match) {
               CONFIG.logger.debug(`>>> Active effect located (${match.id}), deleting`);
                await this.data.sourceObject.deleteEmbeddedDocuments("ActiveEffect", [match.id]);
              }
            }
          }
          CONFIG.logger.debug(">> Looking for new or updated ");
          if (Object.keys(formData.system).includes("attributes")) {
            for (const modKey of Object.keys(formData.system.attributes)) {
              CONFIG.logger.debug(">>> Checking modKey", modKey);
              if (modKey.startsWith("-=")) {
                CONFIG.logger.debug(`>>>> Skipping mod ${modKey} which will be deleted`);
                // skip anything queued for deletion
                continue;
              }
              const match = existingActiveEffects.find(i => i.name === modKey);
              const explodedMods = ModifierHelpers.explodeMod(
                formData.system.attributes[modKey].modtype,
                formData.system.attributes[modKey].mod,
                this.data.sourceObject?.type
              );

              const changes = [];
              for (const curMod of explodedMods) {
                changes.push({
                  key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
                  mode: AE_MODES.ADD,
                  value: formData.system.attributes[modKey].value,
                });
              }

              if (match) {
                // existing entry
                CONFIG.logger.debug(`>>>> Staged AE changes for update: ${JSON.stringify(changes)}`);
                await match.update({
                  changes: changes,
                  disabled: !equipped,
                });
              } else {
                // new entry
                const effect = {
                  name: modKey,
                  changes: changes,
                  disabled: !equipped,
                };
                CONFIG.logger.debug(`>>>> Staged AE for creation: ${JSON.stringify(effect)}`);
                await this.data.sourceObject.createEmbeddedDocuments("ActiveEffect", [effect]);
              }
            }
          }

          // repeat the process, but this time for mods on modifications on the attachment
          CONFIG.logger.debug(">> checking modifications...");
          if (Object.keys(formData.system).includes("itemmodifier")) {
            for (const modifier of Object.values(formData.system.itemmodifier)) {
              if (!Object.keys(modifier.system).includes("attributes")) {
                // skip anything that doesn't have attributes
                CONFIG.logger.debug(`>>> modification ${modifier.name} has no mods, skipping further processing`);
                continue;
              }

              for (const modKey of Object.keys(modifier.system.attributes)) {
                CONFIG.logger.debug(">>> Checking modKey", modKey);
                if (modKey.startsWith("-=")) {
                  CONFIG.logger.debug(`>>>> Skipping mod ${modKey} which will be deleted`);
                  // skip anything queued for deletion
                  continue;
                }


                const match = existingActiveEffects.find(i => i.name === modKey);
                const explodedMods = ModifierHelpers.explodeMod(
                  modifier.system.attributes[modKey].modtype,
                  modifier.system.attributes[modKey].mod,
                  this.data.sourceObject?.type
                );

                const changes = [];
                for (const curMod of explodedMods) {
                  changes.push({
                    key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
                    mode: AE_MODES.ADD,
                    value: modifier.system.attributes[modKey].value,
                  });
                }

                let disabled;
                if (modifier.system.active === equipped) {
                  // if they're both enabled or disabled, use the opposite value
                  disabled = !modifier.system.active;
                } else {
                  // if either is not enabled, disable the active effect
                  disabled = true;
                }

                if (match) {
                  // existing entry
                  CONFIG.logger.debug(`>>>> Staged AE changes for update: ${JSON.stringify(changes)}`);
                  await match.update({
                    changes: changes,
                    disabled: disabled,
                  });
                } else {
                  // new entry
                  const effect = {
                    name: modKey,
                    disabled: disabled,
                    changes: changes,
                  };
                  CONFIG.logger.debug(`>>>> Staged AE for creation: ${JSON.stringify(effect)}`);
                  await this.data.sourceObject.createEmbeddedDocuments("ActiveEffect", [effect]);
                }
              }
            }
          }

          // merge the existing data in so we end up with all fields present.
          // performDeletions:true APPLIES the `-=key` deletion markers (v12+
          // defaults this to false) — otherwise they linger in the merged
          // attributes as `{"-=attr...": null}`, and the next render iterates
          // that null entry into ffg-mod.html, throwing "Cannot convert
          // undefined or null to object" and closing the editor window.
          // The arrays are replaced, not merged, so the modifications are rebuilt over their stored
          // entries first; the bare rows would strip everything the form does not render.
          attachment = foundry.utils.mergeObject(
            attachment,
            {
              ...formData,
              system: {
                ...formData.system,
                itemmodifier: mergeModificationRows(attachment.system.itemmodifier, formData.system.itemmodifier, modificationRows),
              },
            },
            // V14 renamed mergeObject's `performDeletions` to `applyOperators`;
            // feature-detect so the `-=key` deletion markers are applied on both.
            mergeApplyDeletions(),
          );
          // pull the updated data back into our local record of what it should look like
          this.data.clickedObject = attachment;
        }
      }
      if (this.data.standalone) {
        const [self] = updateData;
        await this.data.sourceObject.update({name: self.name, system: self.system});
      } else {
        await this.data.sourceObject.update({system: {itemattachment: updateData}});
        // the effects above hold one rank's worth; scale those of ranked modifications
        await ItemHelpers.syncAEStatus(this.data.sourceObject, this.data.sourceObject.getEmbeddedCollection("ActiveEffect"));
      }
    }

    // if it's a mod, locate the mod to update
    if (this.data.clickedObject.type === "itemmodifier") {
      // Deep clone (see the constructor): mutating the live entries would pre-apply the
      // change to `_source` and make the update at the end of this branch a no-op.
      updateData = foundry.utils.deepClone(this.data.sourceObject.system.itemmodifier);
      for (let modifier of updateData) {
        // select based on names instead of IDs, as IDs are not present here
        if (modifier.name === this.data.clickedObject.name) {
          // iterate over the mods on the existing item and remove them if they are not present in the new data.
          // A modification saved by the old modifications editor may have no attributes at all (see
          // mergeModificationRows); the merge below writes the form's `{}` back and repairs it.
          for (let modKey of Object.keys(modifier.system?.attributes ?? {})) {
            if (!Object.keys(formData.system.attributes).includes(modKey)) {
              formData.system.attributes[`-=${modKey}`] = null;
              delete modifier.system.attributes[modKey];
              // delete the active effect
              const match = existingActiveEffects.find(i => i.name === modKey);
              if (match) {
                CONFIG.logger.debug(`>>> Active effect located (${match.id}), deleting`);
                await this.data.sourceObject.deleteEmbeddedDocuments("ActiveEffect", [match.id]);
              }
            }
          }
          // merge the existing data in so we end up with all fields present
          // (performDeletions:true applies `-=key` markers — see the attachment
          // branch above; otherwise the lingering null entry crashes re-render).
          modifier = foundry.utils.mergeObject(
            modifier,
            formData,
            // V14 renamed mergeObject's `performDeletions` to `applyOperators`;
            // feature-detect so the `-=key` deletion markers are applied on both.
            mergeApplyDeletions(),
          );
          // pull the updated data back into our local record of what it should look like
          this.data.clickedObject = modifier;
        }
      }

      // iterate over the submitted data to find new/updated entries
      for (const modKey of Object.keys(formData.system.attributes)) {
        if (modKey.startsWith("-=")) {
          continue;
        }

        const match = existingActiveEffects.find(i => i.name === modKey);
        const explodedMods = ModifierHelpers.explodeMod(
          formData.system.attributes[modKey].modtype,
          formData.system.attributes[modKey].mod,
          this.data.sourceObject?.type
        );

        const changes = [];
        for (const curMod of explodedMods) {
          changes.push({
            key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
            mode: AE_MODES.ADD,
            value: formData.system.attributes[modKey].value,
          });
        }

        if (match) {
          // existing entry
          CONFIG.logger.debug(`>>>> Staged AE changes for update: ${JSON.stringify(changes)}`);
          await match.update({
            changes: changes,
            disabled: !equipped,
          });
        } else {
          // new entry
          const effect = {
            name: modKey,
            changes: changes,
            disabled: !equipped,
          };
          CONFIG.logger.debug(`>>>> Staged AE for creation: ${JSON.stringify(effect)}`);
          await this.data.sourceObject.createEmbeddedDocuments("ActiveEffect", [effect]);
        }
      }
      await this.data.sourceObject.update({system: {itemmodifier: updateData}});
    }
    // needed to re-render the mod form (as the input can change types based on the selected modType)
    this.render(true)
  }
}

export class talentEditor extends itemEditor {
  /*
    Known issues:
    - The description rich text editor doesn't appear to work
  */
  static DEFAULT_OPTIONS = {
    window: {
      title: "Embedded Talent Editor",
    },
  };

  /** @override */
  get template() {
    const path = "systems/starwarsffg/templates/items/dialogs";
    return `${path}/ffg-embedded-talent.html`;
  }

    /** @override */
  async _prepareContext(_options) {
    // refresh the dynamic title on (re-)render
    this._title = game.i18n.format("SWFFG.Items.Popout.Title", {currentItem: this.data.clickedObject.name, parentItem: this.data.sourceObject.name});

    let activations = CONFIG.FFG.activations;
    let data = await this._enrichData();

    // add in custom skills from the actor, if present
    if (this.data.sourceObject?.actor?.system?.skills) {
      const updatedChoices = foundry.utils.deepClone(data.modifierChoices);
      for (const modifierChoice of Object.keys(CONFIG.FFG.allowableModifierChoices).filter(i => i.indexOf("Skill") >= 0)) {
        updatedChoices[modifierChoice] = this.data.sourceObject?.actor?.system?.skills;
      }
      data.modifierChoices = updatedChoices;
    }

    return {
      activations: activations,
      data: data,
    };
  }

  /**
   * Controls creating, deleting, or modifying mods (which contain modifiers)
   * @param event
   */
  async _modControl(event) {
    if(this.actor && !this.data.sourceObject.parent?.verifyEditModeIsNotEnabled()) return;

    let action = event.currentTarget.getAttribute('data-action');
    if (action === 'create') {
      const nk = new Date().getTime();
      const modifierTypes = CONFIG.FFG.allowableModifierTypes;
      const modifierChoices = CONFIG.FFG.allowableModifierChoices;
      const modificationId = $(event.currentTarget).data("modification-id");
      const direct = this.data.clickedObject.type !== "itemattachment";

      CONFIG.logger.debug(`caught creating a new mod on a talent. data: ${modificationId}, ${direct}`);
      CONFIG.logger.debug(modifierTypes);
      CONFIG.logger.debug(modifierChoices);
      CONFIG.logger.debug(`expected new modtype is ${Object.keys(modifierTypes)[0]}`);
      CONFIG.logger.debug(`expected new mod mod is ${modifierChoices[Object.keys(modifierTypes)[0]]}`);

      let rendered = await foundry.applications.handlebars.renderTemplate(
        'systems/starwarsffg/templates/items/dialogs/ffg-mod.html',
        { // TODO: this should probably be a new item of the correct type so it assumes any changes to the data model automatically
          modifierTypes: modifierTypes,
          modifierChoices: modifierChoices,
          direct: direct,
          number: modificationId,
          attachmentType: 'all',
          id: `attr${nk}`,
          attr: {
            modtype: Object.keys(CONFIG.FFG.allowableModifierTypes)[0],
            mod: Object.keys(CONFIG.FFG.allowableModifierChoices[Object.keys(CONFIG.FFG.allowableModifierTypes)[0]])[0],
            value: 1,
          },
        }
      );

      $(event.currentTarget).parent().parent().children(".attributes-list").append(rendered);
      // update the listeners, so we catch events on these new entries
      this._activateListeners($(event.currentTarget).parent().parent().children(".attributes-list"));
      // submit the changes so it gets saved even if the user reloads without closing the editor
      await this._updateObject(undefined, this._getSubmitData());
    } else if (action === 'delete') {
      $(event.currentTarget).parent().remove();
      // submit the changes so it gets saved even if the user reloads without closing the editor
      await this._updateObject(undefined, this._getSubmitData());
    }
  }

  /**
   * retrieves data and converts rich text editor fields into the enriched version. this results in things like dice displaying
   * @returns {Promise<*>}
   * @private
   */
  async _enrichData() {
    let enriched = this.data;
    enriched.clickedObject.enrichedDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(normalizeOggDudeBreaks(this.data.clickedObject.description));
    return enriched;
  }

  /** @override */
  async _updateObject(event, formData) {
    if(this.actor && !this.data.sourceObject.parent?.verifyEditModeIsNotEnabled()) return;

    CONFIG.logger.debug("Updating talent");
    formData = foundry.utils.expandObject(formData);

    // update the activation label to match the activation
    formData.activationLabel = CONFIG.FFG.activations[formData.activation].label;

    // move attributes out of "system" since they aren't here for talents
    formData.attributes = formData.system?.attributes;
    delete formData.system?.attributes;
    // make sure attributes is a dictionary instead of whatever they end up being
    if (!Object.keys(formData).includes("attributes") || formData.attributes === undefined) {
      formData.attributes = {};
    }

    const existingActiveEffects = this.data.sourceObject.getEmbeddedCollection("ActiveEffect");

    // iterate over attributes on the specialization and remove any that aren't present in the form
    if (Object.keys(this.data.sourceObject.system.talents[this.data.talentId]).includes("attributes") && this.data.sourceObject.system.talents[this.data.talentId].attributes !== undefined) {
      for (const attrKey of Object.keys(this.data.sourceObject.system.talents[this.data.talentId].attributes)) {
        if (!Object.keys(formData.attributes).includes(attrKey)) {
          formData.attributes[`-=${attrKey}`] = null;
          delete this.data.sourceObject.system.attributes[attrKey];
          // delete the active effect
          const match = existingActiveEffects.find(i => i.name === attrKey);
          if (match) {
            CONFIG.logger.debug(`>>> Active effect located (${match.id}), deleting`);
            await this.data.sourceObject.deleteEmbeddedDocuments("ActiveEffect", [match.id]);
          }
        }
      }
    }

    CONFIG.logger.debug(">> Looking for new or updated ");
    // iterate over newly added or updated attributes and create the active effects
    if (Object.keys(formData).includes("attributes")) {
      for (const modKey of Object.keys(formData.attributes)) {
        CONFIG.logger.debug(">>> Checking modKey", modKey);
        if (modKey.startsWith("-=")) {
          CONFIG.logger.debug(`>>>> Skipping mod ${modKey} which will be deleted`);
          // skip anything queued for deletion
          continue;
        }

        const match = existingActiveEffects.find(i => i.name === modKey);
        const explodedMods = ModifierHelpers.explodeMod(
          formData.attributes[modKey].modtype,
          formData.attributes[modKey].mod,
          this.data.sourceObject?.type
        );

        const changes = [];
        for (const curMod of explodedMods) {
          changes.push({
            key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
            mode: AE_MODES.ADD,
            value: formData.attributes[modKey].value,
          });
        }

        if (match) {
          // existing entry
          CONFIG.logger.debug(`>>>> Staged AE changes for update: ${JSON.stringify(changes)}`);
          await match.update({
            changes: changes,
            disabled: !this.data.clickedObject.islearned,
          });
        } else {
          // new entry
          const effect = {
            name: modKey,
            changes: changes,
            disabled: !this.data.clickedObject.islearned,
          };
          CONFIG.logger.debug(`>>>> Staged AE for creation: ${JSON.stringify(effect)}`);
          await this.data.sourceObject.createEmbeddedDocuments("ActiveEffect", [effect]);
        }
      }
    }

    // merge it into the existing talent data
    formData = foundry.utils.mergeObject(
      this.data.sourceObject.system.talents[this.data.talentId],
      formData,
    );

    CONFIG.logger.debug(formData);

    await this.data.sourceObject.update({
      system: {
        talents: {
          [this.data.talentId]: formData,
        },
      },
    });
  }
}

export class forcePowerEditor extends itemEditor {
  /*
    Known issues:
    - The description rich text editor doesn't appear to work
  */
  static DEFAULT_OPTIONS = {
    window: {
      title: "Embedded Force Power Editor",
    },
  };

  /** @override */
  get template() {
    const path = "systems/starwarsffg/templates/items/dialogs";
    return `${path}/ffg-embedded-upgrade.html`;
  }

    /** @override */
  async _prepareContext(_options) {
    // refresh the dynamic title on (re-)render
    this._title = game.i18n.format("SWFFG.Items.Popout.Title", {currentItem: this.data.clickedObject.name, parentItem: this.data.sourceObject.name});

    // build out the mod type and mod choices
    let modTypeChoices = CONFIG.FFG.allowableModifierTypes;
    let modChoices = CONFIG.FFG.allowableModifierChoices;
    let activations = CONFIG.FFG.activations;
    let data = await this._enrichData();

    let modifierChoices = CONFIG.FFG.allowableModifierChoices;

    // add in custom skills from the actor, if present
    if (this.data.sourceObject?.actor?.system?.skills) {
      const updatedChoices = foundry.utils.deepClone(modifierChoices);
      for (const modifierChoice of Object.keys(modifierChoices).filter(i => i.indexOf("Skill") >= 0)) {
        updatedChoices[modifierChoice] = this.data.sourceObject?.actor?.system?.skills;
      }
      data.modifierChoices = updatedChoices;
    }

    return {
      modTypeChoices: modTypeChoices,
      modChoices: modChoices,
      activations: activations,
      data: data,
    };
  }

  /**
   * Controls creating, deleting, or modifying mods (which contain modifiers)
   * @param event
   */
  async _modControl(event) {
    // The control is an <a data-action="create|delete">; stop the click here so
    // it doesn't bubble to ApplicationV2's [data-action] dispatcher / the form,
    // which (on delete) was closing the editor window.
    event.preventDefault();
    event.stopPropagation();
    let action = event.currentTarget.getAttribute('data-action');
    if (action === 'create') {
      const nk = new Date().getTime();
      const modifierTypes = CONFIG.FFG.allowableModifierTypes;
      const modifierChoices = CONFIG.FFG.allowableModifierChoices;
      const modificationId = $(event.currentTarget).data("modification-id");
      const direct = this.data.clickedObject.type !== "itemattachment";

      CONFIG.logger.debug(`caught creating a new mod on an upgrade. data: ${modificationId}, ${direct}`);
      CONFIG.logger.debug(modifierTypes);
      CONFIG.logger.debug(modifierChoices);
      CONFIG.logger.debug(`expected new modtype is ${Object.keys(modifierTypes)[0]}`);
      CONFIG.logger.debug(`expected new mod mod is ${modifierChoices[Object.keys(modifierTypes)[0]]}`);

      let rendered = await foundry.applications.handlebars.renderTemplate(
        'systems/starwarsffg/templates/items/dialogs/ffg-mod.html',
        {
          modifierTypes: modifierTypes,
          modifierChoices: modifierChoices,
          direct: direct,
          number: modificationId,
          attachmentType: 'all',
          id: `attr${nk}`,
          attr: {
            modtype: Object.keys(CONFIG.FFG.allowableModifierTypes)[0],
            mod: Object.keys(CONFIG.FFG.allowableModifierChoices[Object.keys(CONFIG.FFG.allowableModifierTypes)[0]])[0],
            value: 1,
          },
        }
      );

      $(event.currentTarget).parent().parent().children(".attributes-list").append(rendered);
      // update the listeners, so we catch events on these new entries
      this._activateListeners($(event.currentTarget).parent().parent().children(".attributes-list"));
      // submit the changes so it gets saved even if the user reloads without closing the editor
      await this._updateObject(undefined, this._getSubmitData());
    } else if (action === 'delete') {
      $(event.currentTarget).parent().remove();
      // submit the changes so it gets saved even if the user reloads without closing the editor
      await this._updateObject(undefined, this._getSubmitData());
    }
  }

  /**
   * retrieves data and converts rich text editor fields into the enriched version. this results in things like dice displaying
   * @returns {Promise<*>}
   * @private
   */
  async _enrichData() {
    let enriched = this.data;
    enriched.clickedObject.enrichedDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(normalizeOggDudeBreaks(this.data.clickedObject.description));
    return enriched;
  }

  /** @override */
  async _updateObject(event, formData) {
    CONFIG.logger.debug("Updating upgrade");
    formData = foundry.utils.expandObject(formData);

    // move attributes out of "system" since they aren't here for upgrades
    formData.attributes = formData.system?.attributes;
    delete formData.system?.attributes;
    // make sure attributes is a dictionary instead of whatever they end up being
    if (!Object.keys(formData).includes("attributes") || formData.attributes === undefined) {
      formData.attributes = {};
    }

    const existingActiveEffects = this.data.sourceObject.getEmbeddedCollection("ActiveEffect");

    // iterate over attributes on the specialization and remove any that aren't present in the form
    if (Object.keys(this.data.sourceObject.system.upgrades[this.data.upgradeId]).includes("attributes") && this.data.sourceObject.system.upgrades[this.data.upgradeId].attributes !== undefined) {
      for (const attrKey of Object.keys(this.data.sourceObject.system.upgrades[this.data.upgradeId].attributes)) {
        if (!Object.keys(formData.attributes).includes(attrKey)) {
          formData.attributes[`-=${attrKey}`] = null;
          delete this.data.sourceObject.system.attributes[attrKey];
          // delete the active effect
          const match = existingActiveEffects.find(i => i.name === attrKey);
          if (match) {
            CONFIG.logger.debug(`>>> Active effect located (${match.id}), deleting`);
            await this.data.sourceObject.deleteEmbeddedDocuments("ActiveEffect", [match.id]);
          }
        }
      }
    }

    CONFIG.logger.debug(">> Looking for new or updated ");
    // iterate over newly added or updated attributes and create the active effects
    if (Object.keys(formData).includes("attributes")) {
      for (const modKey of Object.keys(formData.attributes)) {
        CONFIG.logger.debug(">>> Checking modKey", modKey);
        if (modKey.startsWith("-=")) {
          CONFIG.logger.debug(`>>>> Skipping mod ${modKey} which will be deleted`);
          // skip anything queued for deletion
          continue;
        }

        const match = existingActiveEffects.find(i => i.name === modKey);
        const explodedMods = ModifierHelpers.explodeMod(
          formData.attributes[modKey].modtype,
          formData.attributes[modKey].mod,
          this.data.sourceObject?.type
        );

        const changes = [];
        for (const curMod of explodedMods) {
          changes.push({
            key: ModifierHelpers.getModKeyPath(curMod['modType'], curMod['mod']),
            mode: AE_MODES.ADD,
            value: formData.attributes[modKey].value,
          });
        }

        if (match) {
          // existing entry
          CONFIG.logger.debug(`>>>> Staged AE changes for update: ${JSON.stringify(changes)}`);
          await match.update({
            changes: changes,
            disabled: !this.data.clickedObject.islearned,
          });
        } else {
          // new entry
          const effect = {
            name: modKey,
            changes: changes,
            disabled: !this.data.clickedObject.islearned,
          };
          CONFIG.logger.debug(`>>>> Staged AE for creation: ${JSON.stringify(effect)}`);
          await this.data.sourceObject.createEmbeddedDocuments("ActiveEffect", [effect]);
        }
      }
    }


    // merge it into the existing upgrade data
    formData = foundry.utils.mergeObject(
      this.data.sourceObject.system.upgrades[this.data.upgradeId],
      formData,
    );

    CONFIG.logger.debug(formData);

    await this.data.sourceObject.update({
      system: {
        upgrades: {
          [this.data.upgradeId]: formData,
        },
      },
    });
  }
}
