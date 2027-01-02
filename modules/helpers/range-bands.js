/**
 * Range bands on the map: how far apart two tokens are in the rules' Engaged / Short / Medium / Long /
 * Extreme bands, the difficulty a personal weapon's attack starts at, and rings showing the bands.
 *
 * Distance is measured in the scene's own units, the numbers Foundry's ruler shows, straight-line
 * between the two tokens' EDGES (a 3x3 vehicle is measured from its side, not its middle), with the
 * difference in elevation added in. Gridless scenes work the same as gridded ones: only the scene's
 * grid size (how big a 1x1 token is) and its grid scale are read, never the grid lines. On a square
 * grid this matches the ruler along rows and columns; diagonals follow a true circle rather than the
 * grid's diagonal rule, since the bands are narrative and the rings are drawn as circles.
 *
 * How far each band reaches is set per scene, in that scene's units (Scene Config, Grid tab), so a
 * space map in kilometres simply gets bigger bands. A band left blank there uses the world default,
 * which is set in grid spaces (Configure Settings > Table Tools) and so scales with every scene.
 *
 * Attack difficulty (setting enableRangeDifficulty): a personal weapon attack made with targets set
 * opens at Easy for Engaged and Short, Average for Medium, Hard for Long and Daunting for Extreme; a
 * melee attack at Average. With several targets the hardest one sets it. The roll dialog says which
 * band was measured and warns when the target is beyond the weapon's range, or not engaged for a
 * melee weapon. Ship weapons are left alone: vehicle combat sets difficulty by silhouette, not range.
 *
 * Rings (setting enableRangeBands, shown per player with the Range Bands token tool): circles around
 * the selected token, one per band, labelled with their reach, and a line to each targeted token
 * saying which band it is in. During a combat the rings stay where the token started moving that
 * turn, so it shows how far it has come, and come back to the token when the turn passes; the 1 / 2 maneuver switch (Character Pilot) shades the
 * Short or Medium band as the area one or two maneuvers cover. Nothing is written anywhere: the start
 * point is read from the movement Foundry reports, and kept only in memory.
 */
import PcAbilities from "./pc-abilities.js";
import { activeCombat, slotKey } from "./combat-turns.js";
import { escapeHTML, loc } from "./html.js";

const BANDS = ["engaged", "short", "medium", "long", "extreme"];
/** World defaults, in grid spaces. */
const DEFAULTS = { engaged: 1, short: 6, medium: 24, long: 60, extreme: 120 };
const SLIDERS = {
  engaged: { min: 0.5, max: 5, step: 0.5 },
  short: { min: 1, max: 30, step: 1 },
  medium: { min: 2, max: 100, step: 1 },
  long: { min: 5, max: 300, step: 5 },
  extreme: { min: 10, max: 600, step: 10 },
};
/** Base difficulty of a ranged attack at each band. */
const RANGED_DIFFICULTY = { engaged: 1, short: 1, medium: 2, long: 3, extreme: 4, beyond: 4 };
const MELEE_DIFFICULTY = 2;
const COLORS = { engaged: 0xf2f2f2, short: 0x3ddc84, medium: 0x4ab3f4, long: 0xf2c14e, extreme: 0xd77ce8 };
const SCENE_FLAG = "rangeBands";
const TOOL = "ffgRangeBands";

const n = (value) => Number(value) || 0;
const capitalize = (band) => band[0].toUpperCase() + band.slice(1);

export default class RangeBands {
  /** Rings, the Pilot readout and the per-scene settings. */
  static get enabled() {
    return game.settings.get("starwarsffg", "enableRangeBands");
  }

  /** Weapon attacks open at the measured band's difficulty. */
  static get difficultyEnabled() {
    return game.settings.get("starwarsffg", "enableRangeDifficulty");
  }

  /** Whether this user has the rings switched on. */
  static get visible() {
    return game.settings.get("starwarsffg", "rangeBandsVisible");
  }

  /** @returns {1|2} the maneuvers shaded on the rings */
  static get maneuvers() {
    return Number(game.settings.get("starwarsffg", "rangeBandsManeuvers")) === 2 ? 2 : 1;
  }

  /* -------------------------------------------- */
  /*  Bands and distances                         */
  /* -------------------------------------------- */

  /** @returns {number} a band's world default, in grid spaces */
  static defaultBand(band) {
    let value = NaN;
    try {
      value = Number(game.settings.get("starwarsffg", `rangeBand${capitalize(band)}`));
    } catch (err) {
      value = NaN;
    }
    return Number.isFinite(value) && value > 0 ? value : DEFAULTS[band];
  }

  /**
   * How far each band reaches on a scene, in its units. Each band is at least as far as the one
   * before it, whatever was typed in.
   * @param {?Scene} [scene]
   * @returns {Record<string, number>}
   */
  static bands(scene = canvas?.scene) {
    const perSpace = n(scene?.grid?.distance) || 1;
    const custom = scene?.getFlag?.("starwarsffg", SCENE_FLAG) ?? {};
    const out = {};
    let previous = 0;
    for (const band of BANDS) {
      const set = Number(custom?.[band]);
      const value = Number.isFinite(set) && set > 0 ? set : this.defaultBand(band) * perSpace;
      out[band] = Math.max(value, previous);
      previous = out[band];
    }
    return out;
  }

  /** @returns {string} the band a distance falls in, or "beyond" past Extreme */
  static bandFor(distance, bands = this.bands()) {
    return BANDS.find((band) => distance <= bands[band] + 1e-6) ?? "beyond";
  }

  /** @returns {string} "Medium" */
  static bandLabel(band) {
    return game.i18n.localize(`SWFFG.RangeBands.Band.${band}`);
  }

  /** @returns {string} "24 m" (or "24" on a scene without units) */
  static formatDistance(distance, scene = canvas?.scene) {
    const rounded = distance >= 10 ? Math.round(distance) : Math.round(distance * 10) / 10;
    const units = scene?.grid?.units ?? "";
    return units ? `${rounded} ${units}` : `${rounded}`;
  }

  /**
   * A token's footprint in canvas pixels, and its elevation, where it stands or is moving to. The stored position:
   * the prepared one still holds the old place in `updateToken`, and follows the movement animation after it.
   */
  static _footprint(token) {
    const document = token.document ?? token;
    const doc = document._source ?? document;
    const sizeX = n(canvas.grid?.sizeX) || n(canvas.grid?.size) || 100;
    const sizeY = n(canvas.grid?.sizeY) || n(canvas.grid?.size) || 100;
    return { x: n(doc.x), y: n(doc.y), w: Math.max(1, n(doc.width)) * sizeX, h: Math.max(1, n(doc.height)) * sizeY, elevation: n(doc.elevation) };
  }

  /**
   * Edge-to-edge distance between two tokens on the viewed scene, in its units.
   * @param {Token} a
   * @param {Token} b
   * @returns {{distance: number, band: string}}
   */
  static measure(a, b) {
    const A = this._footprint(a);
    const B = this._footprint(b);
    const gapX = Math.max(0, A.x - (B.x + B.w), B.x - (A.x + A.w));
    const gapY = Math.max(0, A.y - (B.y + B.h), B.y - (A.y + A.h));
    const perPixel = n(canvas.dimensions?.distancePixels) || (n(canvas.grid?.size) || 100) / (n(canvas.grid?.distance) || 1);
    const flat = Math.hypot(gapX, gapY) / perPixel;
    const distance = Math.hypot(flat, A.elevation - B.elevation);
    return { distance, band: this.bandFor(distance) };
  }

  /**
   * The token an actor is acting through on the viewed scene: its own token for a token actor, else
   * a token linked to it (the selected one first).
   * @param {?Actor} actor
   * @returns {?Token}
   */
  static tokenFor(actor) {
    if (!canvas?.ready || !actor) return null;
    if (actor.isToken) {
      const token = actor.token?.object;
      return token && token.document?.parent?.id === canvas.scene?.id ? token : null;
    }
    const tokens = actor.getActiveTokens?.(true) ?? [];
    return tokens.find((token) => token.controlled) ?? tokens[0] ?? null;
  }

  /** The targets measured to from a token: the user's, other than the token itself. */
  static _targets(token) {
    return Array.from(game.user.targets ?? []).filter((target) => target?.document && target !== token && target.document.parent?.id === canvas.scene?.id);
  }

  /**
   * The bands to each of an actor's current targets, for the Pilot.
   * @returns {?{name: string, band: string, distance: number}[]} null when the actor has no token in view
   */
  static describeTargets(actor) {
    const token = this.tokenFor(actor);
    if (!token) return null;
    return this._targets(token).map((target) => ({ name: target.name, ...this.measure(token, target) }));
  }

  /* -------------------------------------------- */
  /*  Attack difficulty                           */
  /* -------------------------------------------- */

  /** @returns {boolean} whether a weapon is used in melee, by its skill */
  static isMelee(item) {
    const skill = String(item?.system?.skill?.value ?? item?.system?.skill ?? "");
    return /melee|brawl|lightsaber/i.test(skill);
  }

  /** @returns {?string} the farthest band a weapon reaches, from its (modified) range */
  static weaponReach(item) {
    // the loaded ammo may carry further (integrations/special-ammo.js)
    item = game.ffg?.SpecialAmmo?.fired(item) ?? item;
    const raw = String(item?.system?.range?.adjusted || item?.system?.range?.value || "").toLowerCase();
    return BANDS.find((band) => raw === band) ?? BANDS.find((band) => raw.includes(band)) ?? null;
  }

  /**
   * What the measured range does to a weapon attack: its starting difficulty, and what the roll dialog
   * should say. null when nothing was measured (setting off, not a personal weapon, no token in view,
   * no target).
   * @param {?Actor} actor  the attacker (a token actor for an unlinked token)
   * @param {?Item} item
   * @returns {?{difficulty: number, band: string, lines: string[], warnings: string[]}}
   */
  static attack(actor, item) {
    try {
      if (!this.difficultyEnabled || item?.type !== "weapon") return null;
      const token = this.tokenFor(actor);
      if (!token) return null;
      const targets = this._targets(token);
      if (!targets.length) return null;
      const melee = this.isMelee(item);

      // the hardest target sets the difficulty
      let worst = null;
      for (const target of targets) {
        const measured = this.measure(token, target);
        const difficulty = melee ? MELEE_DIFFICULTY : RANGED_DIFFICULTY[measured.band];
        if (!worst || difficulty > worst.difficulty || (difficulty === worst.difficulty && measured.distance > worst.distance)) {
          worst = { ...measured, difficulty, target };
        }
      }

      const difficultyName = game.i18n.localize(`SWFFG.Difficulty${["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"][worst.difficulty]}`);
      const lines = [
        game.i18n.format(targets.length > 1 ? "SWFFG.RangeBands.Roll.Hardest" : "SWFFG.RangeBands.Roll.Target", {
          target: worst.target.name,
          band: worst.band === "beyond" ? game.i18n.localize("SWFFG.RangeBands.Band.beyond") : this.bandLabel(worst.band),
          distance: this.formatDistance(worst.distance),
        }),
        game.i18n.format(melee ? "SWFFG.RangeBands.Roll.Melee" : "SWFFG.RangeBands.Roll.Difficulty", { difficulty: difficultyName }),
      ];

      const warnings = [];
      const reach = this.weaponReach(item);
      for (const target of targets) {
        const { band } = target === worst.target ? worst : this.measure(token, target);
        if (melee && band === "short" && PcAbilities.longMelee(token.actor)) continue;
        if (melee && band !== "engaged") warnings.push(game.i18n.format("SWFFG.RangeBands.Roll.NotEngaged", { target: target.name }));
        else if (!melee && band === "beyond") warnings.push(game.i18n.format("SWFFG.RangeBands.Roll.Beyond", { target: target.name }));
        else if (!melee && reach && BANDS.indexOf(band) > BANDS.indexOf(reach)) {
          warnings.push(game.i18n.format("SWFFG.RangeBands.Roll.OutOfRange", { target: target.name, weapon: item.name, reach: this.bandLabel(reach) }));
        } else if (!melee && band === "engaged" && !game.settings.get("starwarsffg", "enableAttackModifiers")) {
          // with Situational Attack Modifiers on, the exact engaged penalty is listed instead
          warnings.push(game.i18n.format("SWFFG.RangeBands.Roll.EngagedRanged", { target: target.name }));
        }
      }
      return { difficulty: worst.difficulty, band: worst.band, lines, warnings };
    } catch (err) {
      CONFIG.logger?.warn?.("Range bands: could not measure the attack", err);
      return null;
    }
  }

  /**
   * The measured range's note in the roll dialog, above the dice pool. Called on every render.
   * @param {RollBuilderFFG} app
   * @param {jQuery|HTMLElement} html
   */
  static decorateRollBuilder(app, html) {
    const notice = app?.rangeNotice;
    if (!notice) return;
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor || root.querySelector(".ffg-range-panel")) return;
    const panel = document.createElement("div");
    panel.className = "ffg-range-panel";
    panel.innerHTML = [
      ...notice.lines.map((text) => `<div class="ffg-range-line"><i class="fa-solid fa-ruler-horizontal"></i><span>${escapeHTML(text)}</span></div>`),
      ...notice.warnings.map((text) => `<div class="ffg-range-line warning"><i class="fa-solid fa-triangle-exclamation"></i><span>${escapeHTML(text)}</span></div>`),
    ].join("");
    anchor.before(panel);
  }

  /* -------------------------------------------- */
  /*  Rings                                       */
  /* -------------------------------------------- */

  static _container = null;
  static _timer = null;
  /** token id -> where it started moving this turn: {key, x, y} */
  static _anchors = new Map();

  /**
   * @returns {?string} the turn the start points belong to, null out of combat. The slot's claimant is
   *   left out on purpose, so a token moved before its player claims the slot keeps its start point.
   */
  static _turnKey() {
    const combat = activeCombat();
    return combat ? `${combat.id}:${combat.round}:${slotKey(combat.turns?.[combat.turn])}` : null;
  }

  /** @returns {?{x: number, y: number}} where the token started moving this turn */
  static anchorFor(token) {
    const key = this._turnKey();
    const entry = key && token ? this._anchors.get(token.id) : null;
    return entry?.key === key ? entry : null;
  }

  /** Start the rings from where the token stands now (the Pilot's Reset Start). */
  static resetAnchor(token) {
    if (!token) return;
    const key = this._turnKey();
    if (key) this._anchors.set(token.id, { key, x: token.center.x, y: token.center.y });
    else this._anchors.delete(token.id);
    this.refresh();
  }

  /** Remember where a token started moving, the first time it moves in a turn. */
  static _onUpdateToken(document, changes) {
    if (!("x" in changes || "y" in changes)) return;
    const key = this._turnKey();
    if (!key || this._anchors.get(document.id)?.key === key) return;
    const origin = document.movement?.origin;
    if (!origin || !Number.isFinite(Number(origin.x)) || !Number.isFinite(Number(origin.y))) return;
    const sizeX = n(canvas.grid?.sizeX) || n(canvas.grid?.size) || 100;
    const sizeY = n(canvas.grid?.sizeY) || n(canvas.grid?.size) || 100;
    this._anchors.set(document.id, {
      key,
      x: n(origin.x) + (n(origin.width) || n(document.width) || 1) * sizeX / 2,
      y: n(origin.y) + (n(origin.height) || n(document.height) || 1) * sizeY / 2,
    });
  }

  /** Redraw soon; any number of calls in a row draw once. */
  static refresh() {
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.draw();
    }, 0);
  }

  static _ensureContainer() {
    if (!canvas?.ready || !canvas.interface) return null;
    if (this._container && !this._container.destroyed && this._container.parent === canvas.interface) return this._container;
    const container = new PIXI.Container();
    container.name = "ffgRangeBands";
    container.eventMode = "none";
    container.interactiveChildren = false;
    canvas.interface.addChild(container);
    this._container = container;
    return container;
  }

  static _clear() {
    if (!this._container || this._container.destroyed) return;
    for (const child of this._container.removeChildren()) child.destroy({ children: true });
  }

  /** The token the rings are drawn around: the last one this user selected. */
  static _focusToken() {
    const token = canvas?.tokens?.controlled?.at?.(-1) ?? null;
    return token && token.visible !== false && token.document ? token : null;
  }

  static _text(content, color, size) {
    const { PreciseText } = foundry.canvas.containers;
    const style = PreciseText.getTextStyle({ fontSize: size, fill: color, stroke: 0x000000, strokeThickness: Math.max(3, size / 5) });
    const text = new PreciseText(content, style);
    text.anchor.set(0.5, 1);
    return text;
  }

  /** Draw the rings and target lines for this user. */
  static draw() {
    if (!canvas?.ready) return;
    this._clear();
    if (!this.enabled || !this.visible) return;
    const token = this._focusToken();
    if (!token) return;
    const container = this._ensureContainer();
    if (!container) return;

    const bands = this.bands();
    const perPixel = n(canvas.dimensions?.distancePixels) || 1;
    const uiScale = n(canvas.dimensions?.uiScale) || 1;
    const center = token.center;
    const anchor = this.anchorFor(token) ?? center;
    // rings measure from the token's edge, like the bands themselves
    const own = Math.max(token.w, token.h) / 2;
    const movement = this.maneuvers === 2 ? "medium" : "short";
    const fontSize = Math.max(18, n(canvas.dimensions?.size) / 3.5);

    const graphics = new PIXI.Graphics();
    graphics.beginFill(COLORS[movement], 0.08);
    graphics.drawCircle(anchor.x, anchor.y, own + bands[movement] * perPixel);
    graphics.endFill();
    for (const band of BANDS) {
      graphics.lineStyle({ width: (band === movement ? 4 : 2) * uiScale, color: COLORS[band], alpha: 0.9 });
      graphics.drawCircle(anchor.x, anchor.y, own + bands[band] * perPixel);
    }
    // the start point, once the token has moved off it
    if (Math.hypot(anchor.x - center.x, anchor.y - center.y) > 1) {
      graphics.lineStyle({ width: 2 * uiScale, color: 0xffffff, alpha: 0.9 });
      graphics.beginFill(0xffffff, 0.35);
      graphics.drawCircle(anchor.x, anchor.y, Math.max(6, n(canvas.dimensions?.size) / 10));
      graphics.endFill();
    }

    // a line to each target, labelled with its band
    const labels = [];
    for (const target of this._targets(token)) {
      if (target.visible === false) continue;
      const { distance, band } = this.measure(token, target);
      const color = COLORS[band] ?? 0xff5555;
      graphics.lineStyle({ width: 3 * uiScale, color, alpha: 0.95 });
      graphics.moveTo(center.x, center.y);
      graphics.lineTo(target.center.x, target.center.y);
      const label = this._text(`${band === "beyond" ? game.i18n.localize("SWFFG.RangeBands.Band.beyond") : this.bandLabel(band)} · ${this.formatDistance(distance)}`, color, fontSize);
      label.position.set((center.x + target.center.x) / 2, (center.y + target.center.y) / 2);
      labels.push(label);
    }
    container.addChild(graphics);

    for (const band of BANDS) {
      const label = this._text(`${this.bandLabel(band)} · ${this.formatDistance(bands[band])}`, COLORS[band], fontSize);
      label.position.set(anchor.x, anchor.y - own - bands[band] * perPixel - 2);
      container.addChild(label);
    }
    for (const label of labels) container.addChild(label);
  }

  /** Switch this user's rings on or off (the token tool and the Pilot). */
  static async setVisible(visible) {
    if (this.visible !== !!visible) await game.settings.set("starwarsffg", "rangeBandsVisible", !!visible);
  }

  static async setManeuvers(count) {
    await game.settings.set("starwarsffg", "rangeBandsManeuvers", Number(count) === 2 ? 2 : 1);
  }

  /** Keep the token tool's toggle state with the setting when the Pilot changes it. */
  static _syncTool() {
    const tool = ui.controls?.controls?.tokens?.tools?.[TOOL];
    if (!tool || tool.active === this.visible) return;
    tool.active = this.visible;
    ui.controls.render();
  }

  /* -------------------------------------------- */
  /*  Scene Config                                */
  /* -------------------------------------------- */

  /** Add the scene's own band distances to the Grid tab of Scene Config. */
  static _onRenderSceneConfig(app, html) {
    if (!this.enabled || !game.user.isGM) return;
    const root = html instanceof HTMLElement ? html : app?.element;
    const tab = root?.querySelector?.('.tab[data-tab="grid"]');
    const scene = app?.document;
    if (!tab || !scene || tab.querySelector(".ffg-range-bands-config")) return;
    const custom = scene.getFlag("starwarsffg", SCENE_FLAG) ?? {};
    const perSpace = n(scene._source?.grid?.distance) || n(scene.grid?.distance) || 1;
    const units = scene._source?.grid?.units ?? scene.grid?.units ?? "";
    const format = (value) => String(Math.round(value * 100) / 100);
    const rows = BANDS.map((band) => {
      const set = Number(custom?.[band]);
      const value = Number.isFinite(set) && set > 0 ? format(set) : "";
      return `
        <div class="form-group slim">
          <label>${loc(`SWFFG.RangeBands.Band.${band}`)}</label>
          <div class="form-fields">
            <input type="number" name="flags.starwarsffg.${SCENE_FLAG}.${band}" value="${value}" placeholder="${format(this.defaultBand(band) * perSpace)}" min="0" step="any" />
            ${units ? `<span class="units">${escapeHTML(units)}</span>` : ""}
          </div>
        </div>`;
    }).join("");
    const fieldset = document.createElement("fieldset");
    fieldset.className = "ffg-range-bands-config";
    fieldset.innerHTML = `
      <legend>${loc("SWFFG.RangeBands.SceneConfig.Legend")}</legend>
      <p class="hint">${loc("SWFFG.RangeBands.SceneConfig.Hint", { units: units || game.i18n.localize("SWFFG.RangeBands.SceneConfig.NoUnits") })}</p>
      ${rows}`;
    tab.append(fieldset);
  }

  /** A Scene Config save with the band fields left blank writes nothing for a scene that has none. */
  static _onPreUpdateScene(scene, changes) {
    const submitted = changes?.flags?.starwarsffg?.[SCENE_FLAG];
    if (!submitted || scene.getFlag("starwarsffg", SCENE_FLAG) !== undefined) return;
    if (Object.values(submitted).every((value) => value === null || value === undefined || value === "")) {
      delete changes.flags.starwarsffg[SCENE_FLAG];
    }
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** World defaults and this user's own switches. Call during init. */
  static registerSettings() {
    for (const band of BANDS) {
      const key = `rangeBand${capitalize(band)}`;
      game.settings.register("starwarsffg", key, {
        name: `SWFFG.Settings.tools.${key}.Name`,
        hint: `SWFFG.Settings.tools.${key}.Hint`,
        scope: "world",
        config: false,
        type: Number,
        range: SLIDERS[band],
        default: DEFAULTS[band],
        onChange: () => this.refresh(),
      });
    }
    // Hooks.callAll("ffgRangeBandsChanged") lets the Character Pilot redraw its Range buttons.
    game.settings.register("starwarsffg", "rangeBandsVisible", {
      scope: "client",
      config: false,
      type: Boolean,
      default: false,
      onChange: () => {
        this.refresh();
        this._syncTool();
        Hooks.callAll("ffgRangeBandsChanged");
      },
    });
    game.settings.register("starwarsffg", "rangeBandsManeuvers", {
      scope: "client",
      config: false,
      type: Number,
      default: 1,
      onChange: () => {
        this.refresh();
        Hooks.callAll("ffgRangeBandsChanged");
      },
    });
  }

  /** Scene Config fields: must be hooked whether or not the canvas is in use. Call during init. */
  static registerSceneConfig() {
    Hooks.on("renderSceneConfig", (app, html) => this._onRenderSceneConfig(app, html));
    Hooks.on("preUpdateScene", (scene, changes) => this._onPreUpdateScene(scene, changes));
  }

  /** Keep the rings in step with the canvas. Call once at ready. */
  static register() {
    if (!this.enabled) return;
    const redraw = () => this.refresh();
    Hooks.on("canvasReady", () => {
      this._container = null;
      this._anchors.clear();
      redraw();
    });
    Hooks.on("canvasTearDown", () => {
      this._container = null;
    });
    Hooks.on("controlToken", redraw);
    Hooks.on("targetToken", redraw);
    Hooks.on("refreshToken", (token) => {
      if (!this.visible) return;
      if (token.controlled || token.isTargeted) redraw();
    });
    Hooks.on("updateToken", (document, changes) => {
      this._onUpdateToken(document, changes);
      redraw();
    });
    Hooks.on("deleteToken", redraw);
    for (const hook of ["updateCombat", "deleteCombat", "createCombat"]) Hooks.on(hook, redraw);
    Hooks.on("updateScene", (scene, changes) => {
      if (scene.id !== canvas?.scene?.id) return;
      if (foundry.utils.hasProperty(changes, `flags.starwarsffg.${SCENE_FLAG}`) || "grid" in changes) redraw();
    });
    redraw();
  }

  /**
   * The token tool that shows and hides this user's rings.
   * @param {Function} add  adds a tool to the token controls
   */
  static addTool(add) {
    let active = false;
    try {
      active = this.visible;
    } catch (err) {
      active = false;
    }
    add({
      name: TOOL,
      order: 104,
      title: "SWFFG.RangeBands.Tool",
      icon: "fa-solid fa-bullseye",
      toggle: true,
      active,
      onChange: (_event, value) => {
        this.setVisible(value);
      },
    });
  }
}

export { BANDS as RANGE_BANDS };
