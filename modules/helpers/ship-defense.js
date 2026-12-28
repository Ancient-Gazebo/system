/**
 * The defense zones of a targeted vehicle (Age of Rebellion p.244): an attack at a ship or vehicle gets a setback die
 * per point of defense in the zone it hits, under the same Use Defense setting as personal defence.
 *
 *  - Silhouette 4 or lower: the defender chooses, so the strongest zone counts.
 *  - Silhouette 5 or higher: where the ships are decides. The roll dialog opens on the fore zone and lets the zone be
 *    picked; the choice is laid over the pool as the difference to what is already in it.
 *
 * The zones' values are the prepared ones, so attachments, Angle Deflector Shields, Defensive Driving's effect and
 * Critical Hits are in them and nothing is added twice.
 */
import { escapeHTML } from "./html.js";

export const ZONES = ["fore", "port", "starboard", "aft"];
const LARGE = 5;

const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const t = (key, data) => (data ? game.i18n.format(`SWFFG.ShipDefense.${key}`, data) : game.i18n.localize(`SWFFG.ShipDefense.${key}`));
const zoneLabel = (zone) => game.i18n.localize(`SWFFG.VehiclePilot.Zone.${zone}`);

export default class ShipDefense {
  static zone(vehicle, zone) {
    return nat(vehicle?.system?.stats?.shields?.[zone]);
  }

  static large(vehicle) {
    return nat(vehicle?.system?.stats?.silhouette?.value) >= LARGE;
  }

  /** The zone an attack hits when nobody picked one. */
  static defaultZone(vehicle) {
    if (this.large(vehicle)) return "fore";
    return ZONES.reduce((best, zone) => (this.zone(vehicle, zone) > this.zone(vehicle, best) ? zone : best), "fore");
  }

  /** Setback dice a targeted vehicle gives an attack at it. */
  static dice(vehicle, zone = null) {
    if (vehicle?.type !== "vehicle") return 0;
    return this.zone(vehicle, zone ?? this.defaultZone(vehicle));
  }

  /** The vehicles this user attacks, leaving out the one that fires. */
  static _targets(app) {
    const item = app?.roll?.item;
    if (item?.type !== "weapon" && item?.type !== "shipweapon") return [];
    const own = item?.actor?.uuid ?? null;
    return [...(game.user.targets ?? [])].map((token) => token.actor).filter((actor) => actor?.type === "vehicle" && actor.uuid !== own);
  }

  /** The Defense Zone select of the roll dialog. */
  static decorateRollBuilder(app, html) {
    const root = html?.[0] ?? html;
    if (!root?.querySelector || root.querySelector(".ffg-ship-zone") || !game.settings.get("starwarsffg", "useDefense")) return;
    const targets = this._targets(app);
    // a mixed bag of targets keeps the highest defence of all of them
    if (targets.length !== 1 || game.user.targets.size !== 1) return;
    const vehicle = targets[0];
    if (!ZONES.some((zone) => this.zone(vehicle, zone))) return;
    const anchor = root.querySelector(".dice-pool-dialog .dice-pool");
    if (!anchor) return;
    app._shipZone ??= { zone: this.defaultZone(vehicle), dice: this.dice(vehicle) };
    const shown = game.user.isGM || vehicle.testUserPermission(game.user, "OBSERVER");
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-ship-zone";
    panel.innerHTML = `<label class="ffg-quality-autofire" data-tooltip="${escapeHTML(t(this.large(vehicle) ? "HintLarge" : "HintSmall"))}">${escapeHTML(t("Zone"))}
      <select>${ZONES.map((zone) => `<option value="${zone}" ${zone === app._shipZone.zone ? "selected" : ""}>${escapeHTML(zoneLabel(zone))}${shown ? ` (${this.zone(vehicle, zone)})` : ""}</option>`).join("")}</select></label>`;
    anchor.before(panel);
    panel.querySelector("select").addEventListener("change", (event) => {
      event.stopPropagation();
      const zone = event.currentTarget.value;
      const dice = this.dice(vehicle, zone);
      app.dicePool.setback = Math.max(0, (Number(app.dicePool.setback) || 0) + dice - app._shipZone.dice);
      app._shipZone = { zone, dice };
      app._initializeInputs(html);
    });
  }

  /** The dialog rebuilt its pool, which holds the default zone's dice again. */
  static reapply(app) {
    const picked = app?._shipZone;
    const vehicle = picked ? this._targets(app)[0] : null;
    if (!vehicle) return;
    app.dicePool.setback = Math.max(0, (Number(app.dicePool.setback) || 0) + picked.dice - this.dice(vehicle));
  }
}
