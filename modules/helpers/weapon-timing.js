/**
 * The weapon qualities that are about WHEN and HOW a weapon fires (Weapon Qualities toggle):
 *
 *   Stun Setting   a tick box in the roll dialog. The attack gets Stun Damage and range Short at most. The weapon stays on
 *                  the setting until it is switched back (`flags.starwarsffg.stunSetting`), as switching is an incidental
 *   Slow-Firing X  in combat, the round it was fired is kept on the weapon; X rounds have to pass in between (fired in
 *                  round 1, Slow-Firing 1 fires again in round 3)
 *   Prepare X      X maneuvers before the weapon is used, counted on the weapon for the encounter: once set up it stays so.
 *                  Taken from the Character Pilot, or offered at the Roll button
 *   Guided X       activated on a miss (Spend Results): when the round ends a card offers the follow-up attack: X ability
 *                  dice against a difficulty from silhouette 0 to the target's. It may be activated again on another miss
 *
 * Neither wait blocks the attack: the Roll button asks first, since what the fiction allows is the table's call.
 * The record is `flags.starwarsffg.timing` `{encounter, prepared, combat, fired, slow}`, written through gm-bridge's
 * "weapon-timing" op, because a gunner may not own the ship.
 */
import WeaponQualities from "./weapon-qualities.js";
import AttackModifiers, { silhouetteOf } from "./attack-modifiers.js";
import RangeBands from "./range-bands.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { activeCombat } from "./combat-turns.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML } from "./html.js";
import { getAdversaryLevel } from "./token.js";
import { carriedFlags } from "../dice/reroll.js";
import { RollFFG } from "../dice/roll.js";
import { DicePoolFFG } from "../dice/pool.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";

const QUEUE_FLAG = "guidedAttacks";
const SHORT = "short";

const t = (key, data) => (data ? game.i18n.format(`SWFFG.WeaponTiming.${key}`, data) : game.i18n.localize(`SWFFG.WeaponTiming.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const TYPES = ["weapon", "shipweapon"];

const encounter = () => {
  try {
    return Math.max(1, nat(game.settings.get("starwarsffg", "recoveryEncounter")));
  } catch (err) {
    return 1;
  }
};

/** The world's own copy of what a dialog rolls (a crew roll hands over the item with the crew's data merged in). */
const live = (item) => {
  if (!TYPES.includes(item?.type) || item.flags?.starwarsffg?.ram) return null;
  const found = item.uuid ? fromUuidSync(item.uuid, { strict: false }) : null;
  return found instanceof Item ? found : item instanceof Item ? item : null;
};

export default class WeaponTiming {
  static get enabled() {
    return WeaponQualities.enabled;
  }

  /** The weapons a dialog fires: the one it was opened for, and a two-weapon check's second. */
  static _weapons(app) {
    const first = live(app?.roll?.item);
    const pair = app?._twoWeapon;
    const second = pair ? (pair.uuid ? fromUuidSync(pair.uuid, { strict: false }) : first?.actor?.items?.get(pair.id)) : null;
    return [first, second].filter((item) => item instanceof Item);
  }

  /* -------------------------------------------- */
  /*  Slow-Firing and Prepare                     */
  /* -------------------------------------------- */

  static _record(item) {
    return item?.flags?.starwarsffg?.timing ?? {};
  }

  /** The rounds a weapon still has to wait, in the running combat. */
  static waiting(item) {
    const combat = activeCombat();
    const record = this._record(item);
    if (!this.enabled || !combat || record.combat !== combat.id || !nat(record.fired)) return 0;
    // of the shot that was fired, when special ammo made it one: other ammo may be loaded by now
    const rank = nat(record.slow) || (WeaponQualities.fired(item).slowfiring?.rank ?? 0);
    return rank ? nat(record.fired + rank + 1 - combat.round) : 0;
  }

  /** The Prepare rating and how much of it is done this encounter. null for a weapon without it. */
  static preparation(item) {
    if (!this.enabled) return null;
    const rank = WeaponQualities.fired(item).prepare?.rank ?? 0;
    if (!rank) return null;
    const record = this._record(item);
    const done = nat(record.encounter) === encounter() ? Math.min(rank, nat(record.prepared)) : 0;
    return { rank, done, missing: rank - done };
  }

  static async _write(item, change) {
    if (!item?.id) return;
    const timing = { ...this._record(item), ...change };
    if (item.isOwner) return item.update({ "flags.starwarsffg.timing": timing });
    if (item.actor) return applyToTargetActor(item.actor, { type: "weapon-timing", itemId: item.id, timing });
  }

  /** Count preparation maneuvers already paid for. */
  static async prepare(item, count = 1) {
    const state = this.preparation(item);
    if (!state?.missing) return;
    await this._write(item, { encounter: encounter(), prepared: Math.min(state.rank, state.done + count) });
  }

  /** The Character Pilot's rows: equipped weapons that are not set up yet. */
  static toPrepare(actor) {
    if (!activeCombat()) return [];
    return (actor?.items ?? [])
      .filter((item) => item.type === "weapon" && item.system?.equippable?.equipped)
      .map((item) => ({ item, state: this.preparation(item) }))
      .filter(({ state }) => state?.missing)
      .map(({ item, state }) => ({ item, label: t("PrepareButton", { weapon: item.name, done: state.done, rank: state.rank }) }));
  }

  /**
   * The Roll button: a weapon that is cooling down or not set up asks first.
   * @returns {Promise<boolean>} whether to go on
   */
  static async ready(app) {
    if (!this.enabled || !activeCombat()) return true;
    const actor = app?._roller?.();
    for (const item of this._weapons(app)) {
      const rounds = this.waiting(item);
      if (rounds) {
        const go = await DialogV2.confirm({ window: { title: item.name }, content: `<p>${escapeHTML(t("StillWaiting", { weapon: item.name, count: rounds }))}</p>`, rejectClose: false });
        if (go !== true) return false;
      }
      const missing = this.preparation(item)?.missing ?? 0;
      if (!missing) continue;
      const pilot = game.ffg.CharacterPilot;
      const payer = ["character", "nemesis", "rival", "minion"].includes(actor?.type) ? actor : null;
      const plan = payer && pilot?.enabled ? pilot.planManeuvers(payer, missing) : null;
      const cost = plan?.strain ? t(strainTrack(payer, true) === "wounds" ? "CostWounds" : "CostStrain", { count: plan.strain }) : "";
      const answer = await DialogV2.wait({
        window: { title: item.name },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${escapeHTML(t("NotPrepared", { weapon: item.name, count: missing }))}</p>${payer && !plan ? `<p class="notes">${escapeHTML(t("NoRoom"))}</p>` : ""}`,
        buttons: [
          ...(plan ? [{ action: "prepare", icon: "fa-solid fa-screwdriver-wrench", label: t("PrepareNow", { count: missing, cost }), default: true }] : []),
          { action: "fire", icon: "fa-solid fa-burst", label: t("FireAnyway") },
          { action: "cancel", icon: "fa-solid fa-xmark", label: game.i18n.localize("SWFFG.Cancel") },
        ],
        rejectClose: false,
      });
      if (answer === "fire") continue;
      if (answer !== "prepare") return false;
      if (!(await applyToTargetActor(payer, { type: "take-maneuvers", count: missing }))) return false;
      await this.prepare(item, missing);
    }
    return true;
  }

  /** The roll is made: a Slow-Firing weapon starts its wait. */
  static async afterRoll(app, roll) {
    const combat = activeCombat();
    if (!this.enabled || !combat) return;
    // the ammo as the roll recorded it: its round may be spent already
    const shots = [roll?.specialAmmo, roll?.twoWeapon?.specialAmmo];
    for (const [index, item] of this._weapons(app).entries()) {
      const ammo = shots[index];
      const slow = WeaponQualities.qualities(ammo ? game.ffg.SpecialAmmo.fired(item, ammo) : item).slowfiring;
      if (slow) await this._write(item, { combat: combat.id, fired: combat.round, slow: ammo ? slow.rank : 0 });
    }
  }

  /* -------------------------------------------- */
  /*  Stun Setting                                */
  /* -------------------------------------------- */

  static hasStunSetting(item) {
    if (!this.enabled || !item) return false;
    const qualities = WeaponQualities.fired(item);
    return Boolean(qualities.stunsetting) && !qualities.stundamage;
  }

  static onStun(item) {
    return this.hasStunSetting(item) && Boolean(item.flags?.starwarsffg?.stunSetting);
  }

  /** Whether a weapon is on stun for this dialog: its own box, else how the weapon was left. */
  static _stunned(app, item) {
    return this.hasStunSetting(item) && (app?._stunSetting?.[item.id] ?? this.onStun(item));
  }

  /** The attack's boosts with Stun Damage and the short range, for a weapon fired on stun. */
  static async stunBoosts(app, item, boosts) {
    const weapon = live(item);
    if (!weapon || !this._stunned(app, weapon)) return boosts;
    const { default: AttackBoosts } = await import("./attack-boosts.js");
    const out = { damage: boosts?.damage ?? 0, crit: boosts?.crit ?? 0, qualities: [...(boosts?.qualities ?? [])], note: boosts?.note ?? "", range: "Short" };
    // Merciful Shot may have brought it already
    if (!out.qualities.some((quality) => String(quality.name).toLowerCase() === "stun damage")) {
      const found = await AttackBoosts.lookupQuality("Stun Damage");
      out.qualities.push({ name: "Stun Damage", rank: 0, description: found?.description ?? "", img: found?.img ?? null });
    }
    out.note = [out.note, t("StunSetting")].filter(Boolean).join(", ");
    return out;
  }

  /* -------------------------------------------- */
  /*  Roll dialog                                 */
  /* -------------------------------------------- */

  /** Draw the panel; again when the second weapon changes (helpers/two-weapon.js). */
  static decorateRollBuilder(app) {
    const root = app?.element;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    root?.querySelector?.(".ffg-weapon-timing")?.remove();
    if (!anchor || !this.enabled) return;
    const rows = [];
    for (const item of this._weapons(app)) {
      if (this.hasStunSetting(item)) {
        const on = this._stunned(app, item);
        rows.push(`<label class="ffg-quality-autofire"><input type="checkbox" data-stun="${escapeHTML(item.id)}" ${on ? "checked" : ""} /> ${escapeHTML(t("StunBox", { weapon: item.name }))}</label>`);
        const far = on ? this._beyondShort(app) : null;
        if (far) rows.push(`<div class="ffg-quality-line"><i class="fa-solid fa-triangle-exclamation"></i><span>${escapeHTML(t("StunTooFar", { name: far }))}</span></div>`);
      }
      const rounds = this.waiting(item);
      if (rounds) rows.push(`<div class="ffg-quality-line"><i class="fa-solid fa-hourglass-half"></i><span>${escapeHTML(t("Waiting", { weapon: item.name, count: rounds }))}</span></div>`);
      const state = activeCombat() ? this.preparation(item) : null;
      if (state) rows.push(`<div class="ffg-quality-line"><i class="fa-solid fa-screwdriver-wrench"></i><span>${escapeHTML(t(state.missing ? "PreparedSoFar" : "Prepared", { weapon: item.name, done: state.done, rank: state.rank }))}</span></div>`);
    }
    if (!rows.length) return;
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-weapon-timing";
    panel.innerHTML = rows.join("");
    anchor.before(panel);
    for (const box of panel.querySelectorAll("[data-stun]")) {
      box.addEventListener("change", async () => {
        const item = this._weapons(app).find((weapon) => weapon.id === box.dataset.stun);
        if (!item) return;
        const on = box.checked;
        (app._stunSetting ??= {})[item.id] = on;
        this.decorateRollBuilder(app);
        if (item.isOwner) await item.update({ "flags.starwarsffg.stunSetting": on });
      });
    }
  }

  /** The name of a target further off than short range, if the map knows. */
  static _beyondShort(app) {
    const own = RangeBands.tokenFor(app?._roller?.());
    if (!own) return null;
    for (const target of game.user.targets ?? []) {
      const band = RangeBands.measure(own, target)?.band;
      if (band && !["engaged", SHORT].includes(band)) return target.name;
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Guided                                      */
  /* -------------------------------------------- */

  /**
   * Guided was activated on a missed attack: the follow-up waits for the round to end; with no combat running it comes
   * at once. Runs where the spend is carried out (the active GM, else the spender).
   */
  static async guided(message, target, rank, weapon = "primary") {
    const entry = {
      message: message.id,
      weapon,
      rank: Math.max(1, nat(rank)),
      target: target?.token?.uuid ?? target?.uuid ?? message.flags?.starwarsffg?.attack?.targets?.[0] ?? null,
    };
    const combat = activeCombat();
    if (combat?.started && combat.isOwner) {
      await combat.setFlag("starwarsffg", QUEUE_FLAG, [...(combat.flags?.starwarsffg?.[QUEUE_FLAG] ?? []), { ...entry, round: combat.round }]);
      return;
    }
    await this._post(entry);
  }

  static async _post(entry) {
    const message = game.messages.get(entry.message);
    const name = this._weaponCopy(message, entry.weapon)?.name;
    if (!name) return;
    const token = entry.target ? await fromUuid(entry.target).catch(() => null) : null;
    const text = token ? t("Guided.Text", { weapon: name, target: token.name, rank: entry.rank, difficulty: this._difficulty(token) }) : t("Guided.NoTarget", { weapon: name, rank: entry.rank });
    await ChatMessage.create({
      // the attacker's player rolls it, and has to be able to mark the card
      author: message.author?.id ?? game.user.id,
      speaker: message.speaker,
      whisper: (message.whisper ?? []).map((user) => user?.id ?? user).filter(Boolean),
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-auto"><i class="fa-solid fa-rocket"></i> ${escapeHTML(text)}</div><button type="button" class="ffg-guided-attack"><i class="fa-solid fa-dice-d20"></i> ${escapeHTML(t("Guided.Button"))}</button></div>`,
      flags: { starwarsffg: { guided: entry } },
    });
  }

  static _weaponCopy(message, weapon) {
    const roll = message?.rolls?.[0];
    return (weapon === "second" ? roll?.twoWeapon?.data : roll?.data) ?? null;
  }

  static _difficulty(token) {
    return AttackModifiers.shipDifficulty(0, token?.actor ? silhouetteOf(token.actor, token.object ?? token) : 1);
  }

  static _mayRoll(message) {
    return game.user.isGM || message.author?.id === game.user.id;
  }

  /** The follow-up attack, with the weapon as the first one fired it. */
  static async rollGuided(card) {
    const entry = card?.flags?.starwarsffg?.guided;
    if (!entry || entry.done || !this._mayRoll(card)) return;
    const message = game.messages.get(entry.message);
    const roll = message?.rolls?.[0];
    const data = this._weaponCopy(message, entry.weapon);
    if (!roll || !data) return ui.notifications.warn(t("Guided.Gone"));
    // whoever is targeted now, when the first attack had nobody
    const uuid = entry.target ?? game.user.targets.first()?.document?.uuid ?? null;
    const token = uuid ? await fromUuid(uuid).catch(() => null) : null;
    const pool = new DicePoolFFG({ ability: entry.rank, difficulty: this._difficulty(token) });
    if (token?.actor) {
      if (game.settings.get("starwarsffg", "useDefense")) pool.setback += nat(token.actor.system?.stats?.defence?.ranged);
      if (game.settings.get("starwarsffg", "enableAdversaryCalc")) pool.upgradeDifficulty(nat(getAdversaryLevel(token.actor)));
    }
    // marked first: a double click must not roll it twice
    await card.update({ "flags.starwarsffg.guided.done": true });
    const attack = new RollFFG(pool.renderDiceExpression(), data, pool, roll.flavorText);
    const second = entry.weapon === "second" ? roll.twoWeapon : null;
    const boosts = second ? second.boosts : roll.attackBoosts;
    const ammo = second ? second.specialAmmo : roll.specialAmmo;
    if (boosts) attack.attackBoosts = boosts;
    if (ammo) attack.specialAmmo = ammo;
    // the same missile: no second round is spent on it
    attack.rerolled = true;
    await attack.evaluate();
    const { check } = carriedFlags(message);
    await attack.toMessage({
      user: game.user.id,
      speaker: message.speaker,
      flavor: t("Guided.Flavor", { weapon: data.name }),
      flags: { starwarsffg: { ...(check ? { check } : {}), attack: { targets: uuid ? [uuid] : [], autofire: false, calledShot: null } } },
    });
  }

  /** A card whose attack was rolled shows it; whoever may not roll it sees no button. */
  static bindChatMessage(message, html) {
    const entry = message.flags?.starwarsffg?.guided;
    const button = entry ? html.querySelector?.(".ffg-guided-attack") : null;
    if (!button) return;
    if (!this._mayRoll(message)) button.remove();
    else if (entry.done) {
      button.disabled = true;
      button.textContent = t("Guided.Done");
    }
  }

  static async _release(combat, ended = false) {
    if (game.users.activeGM?.id !== game.user.id) return;
    const queue = combat.flags?.starwarsffg?.[QUEUE_FLAG] ?? [];
    const due = queue.filter((entry) => ended || entry.round < combat.round);
    if (!due.length) return;
    if (!ended) await combat.setFlag("starwarsffg", QUEUE_FLAG, queue.filter((entry) => !due.includes(entry)));
    for (const entry of due) await this._post(entry);
  }

  static register() {
    Hooks.on("updateCombat", (combat, changed) => {
      if ("round" in changed) this._release(combat).catch((err) => CONFIG.logger?.warn?.("Guided: could not post the follow-up attack", err));
    });
    Hooks.on("deleteCombat", (combat) => this._release(combat, true).catch((err) => CONFIG.logger?.warn?.("Guided: could not post the follow-up attack", err)));
    // caught for the whole page: see "A button inside a roll card" in CLAUDE.md
    const onClick = (event) => {
      const button = event.target?.closest?.(".ffg-guided-attack");
      const message = button ? game.messages.get(button.closest("[data-message-id]")?.dataset.messageId) : null;
      if (!message) return;
      event.preventDefault();
      event.stopPropagation();
      if (!button.disabled) this.rollGuided(message).catch((err) => CONFIG.logger?.error?.("Guided: the follow-up attack failed", err));
    };
    document.addEventListener("click", onClick, { capture: true });
    Hooks.on("openDetachedWindow", (_id, win) => win?.document?.addEventListener("click", onClick, { capture: true }));
  }
}
