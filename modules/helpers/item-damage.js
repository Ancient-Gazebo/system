/**
 * Item damage (Minor / Moderate / Major) on every item that can be damaged, and repairing it (5.0.26).
 *
 * Weapons, ship weapons and armour keep it in `system.status`; gear has no such field, so a gear item's is
 * `flags.starwarsffg.itemDamage`. What it does (EotE "Damaged Items", table rulings):
 *  - weapons: Minor +1 setback, Moderate +1 difficulty, Major unusable (DiceHelpers.getWeaponStatus, as before);
 *  - armour: Minor -1 melee and ranged defence, Moderate -1 soak as well, Major gives nothing;
 *  - gear: Minor +1 setback, Moderate +1 difficulty on the skills its rows improve, Major gives nothing (its Active
 *    Effects are suppressed, ActiveEffectFFG#isSuppressed).
 *
 * An item's own rules when it is damaged (`flags.starwarsffg.onDamage`, written by the Crafting Wizard):
 *  `double` (Fragile Components: two steps for one), `moderate` (Fragile: never less than Moderate), `wounds` / `strain`
 *  for its user (Nasty Fragmentation, Nasty Recoil), `crit` (Volatile Construction: a Critical Injury), `loseQualities`
 *  (Delicate Circuits: those qualities switched off until it is repaired).
 * Repairs (`flags.starwarsffg.repair`): `costMult` (Expensive x2), `costPct` / `timePct` (Rapid Servicing -10% / -20% a
 * rank), `difficulty`. A repair costs 25% / 50% / 75% of the base price by step and is an Easy / Average / Hard Mechanics
 * check.
 *
 * Gear damaged by the Crafting Wizard before 5.0.26 kept it in `flags.swffg-crafting.toolDamage` with a "(Minor Damage)" name
 * tag, and its harm in `flags.swffg-crafting.onDamage`: both are read, and the next damage or repair moves the item over.
 */
import { characteristicDiceFields } from "../config/ffg-modifiers.js";
import CurrencyManager from "./currency.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { escapeHTML } from "./html.js";
import CheckOutcome from "../dice/check-outcome.js";

export const STEPS = ["None", "Minor", "Moderate", "Major"];
const STATUS_TYPES = new Set(["weapon", "shipweapon", "armour"]);
const COST_PCT = { Minor: 25, Moderate: 50, Major: 75 };
const DIFFICULTY = { Minor: 1, Moderate: 2, Major: 3 };
const CRAFTING = "swffg-crafting";
const n = (v) => Math.trunc(Number(v)) || 0;
const TAG = /\s*\((?:Minor|Moderate|Major) Damage\)\s*$/;

export default class ItemDamage {
  static damageable(item) {
    return STATUS_TYPES.has(item?.type) || item?.type === "gear";
  }

  /** "None" | "Minor" | "Moderate" | "Major" */
  static step(item) {
    if (!item) return "None";
    const raw = STATUS_TYPES.has(item.type) ? item.system?.status : item.flags?.starwarsffg?.itemDamage ?? item.flags?.[CRAFTING]?.toolDamage;
    return STEPS.includes(raw) ? raw : "None";
  }

  static label(step) {
    return game.i18n.localize(CONFIG.FFG.itemstatus?.[step]?.label ?? step);
  }

  /** The update that sets an item's step. */
  static _update(item, step) {
    if (STATUS_TYPES.has(item.type)) return { "system.status": step };
    const update = { "flags.starwarsffg.itemDamage": step === "None" ? null : step };
    // the Crafting Wizard's old track moves over
    if (item.flags?.[CRAFTING]?.toolDamage) {
      update[`flags.${CRAFTING}.toolDamage`] = null;
      if (TAG.test(item.name ?? "")) update.name = item.name.replace(TAG, "");
    }
    return update;
  }

  /** An item's own rules when damaged (the system's flag, else the Crafting Wizard's older one). */
  static rules(item) {
    return item?.flags?.starwarsffg?.onDamage ?? item?.flags?.[CRAFTING]?.onDamage ?? {};
  }

  /** Write an item's step (through the GM for an item the user does not own). */
  static async _write(item, update) {
    if (item.isOwner) return item.update(update);
    const actor = item.parent;
    if (!(actor instanceof Actor)) return null;
    return applyToTargetActor(actor, { type: "item-damage", itemId: item.id, update });
  }

  /**
   * Damage an item some steps, with its own rules.
   * @returns {Promise<?{from: string, to: string, lines: string[]}>}
   */
  static async damage(item, steps = 1, { card = true } = {}) {
    if (!this.damageable(item) || steps <= 0) return null;
    const rules = this.rules(item);
    const from = this.step(item);
    let idx = STEPS.indexOf(from) + (rules.double ? steps * 2 : steps);
    if (rules.moderate) idx = Math.max(idx, 2);
    const to = STEPS[Math.min(3, idx)];
    if (to === from) return { from, to, lines: [] };
    const update = this._update(item, to);
    // Delicate Circuits: its qualities switch off while damaged, recorded so a repair switches them back
    const lose = (Array.isArray(rules.loseQualities) ? rules.loseQualities : []).map((q) => String(q).toLowerCase());
    if (lose.length && Array.isArray(item.system?.itemmodifier)) {
      const off = [];
      const list = item.system.itemmodifier.map((q) => {
        const name = String(q?.name ?? "").replace(/\s*\d+$/, "").toLowerCase();
        if (lose.includes(name) && q.system?.active !== false) { off.push(q.name); return { ...q, system: { ...(q.system ?? {}), active: false } }; }
        return q;
      });
      if (off.length) {
        update["system.itemmodifier"] = list;
        update["flags.starwarsffg.qualitiesOff"] = [...new Set([...(item.flags?.starwarsffg?.qualitiesOff ?? []), ...off])];
      }
    }
    await this._write(item, update);
    const lines = [game.i18n.format("SWFFG.ItemDamage.Damaged", { item: item.name, step: this.label(to) })];
    const actor = item.parent instanceof Actor ? item.parent : null;
    if (actor) {
      if (n(rules.wounds)) {
        await applyToTargetActor(actor, { type: "damage", path: "system.stats.wounds.value", delta: n(rules.wounds), floor: true });
        lines.push(game.i18n.format("SWFFG.ItemDamage.Wounds", { name: actor.name, n: n(rules.wounds) }));
      }
      if (n(rules.strain)) {
        await applyToTargetActor(actor, { type: "damage", path: "system.stats.strain.value", delta: n(rules.strain), floor: true });
        lines.push(game.i18n.format("SWFFG.ItemDamage.Strain", { name: actor.name, n: n(rules.strain) }));
      }
      if (rules.crit) {
        lines.push(game.i18n.format("SWFFG.ItemDamage.Crit", { name: actor.name }));
        try {
          const { ApplyCrit } = await import("./apply-crit.js");
          await ApplyCrit.openRoller(actor, {});
        } catch (err) {
          CONFIG.logger?.warn?.("Item damage: could not open the Critical roller", err);
        }
      }
    }
    if (update["flags.starwarsffg.qualitiesOff"]) lines.push(game.i18n.format("SWFFG.ItemDamage.QualitiesOff", { list: update["flags.starwarsffg.qualitiesOff"].join(", ") }));
    if (card) await this._card(actor, lines);
    return { from, to, lines };
  }

  /** Repair an item fully: undamaged, its switched-off qualities back on. */
  static async repair(item) {
    if (!this.damageable(item)) return false;
    const update = this._update(item, "None");
    const off = (item.flags?.starwarsffg?.qualitiesOff ?? []).map((q) => String(q));
    if (off.length && Array.isArray(item.system?.itemmodifier)) {
      update["system.itemmodifier"] = item.system.itemmodifier.map((q) => (off.includes(q?.name) ? { ...q, system: { ...(q.system ?? {}), active: true } } : q));
      update["flags.starwarsffg.qualitiesOff"] = null;
    }
    await this._write(item, update);
    await this.backOnline(item);
    return true;
  }

  /** Painful Calibration (`flags.starwarsffg.onRepair.wounds`): wounds for its user whenever it is repaired or comes back on. */
  static async backOnline(item) {
    const wounds = n(item?.flags?.starwarsffg?.onRepair?.wounds);
    const actor = item?.parent instanceof Actor ? item.parent : null;
    if (!wounds || !actor) return;
    await applyToTargetActor(actor, { type: "damage", path: "system.stats.wounds.value", delta: wounds, floor: true });
    await this._card(actor, [game.i18n.format("SWFFG.ItemDamage.Calibration", { name: actor.name, n: wounds, item: item.name })]);
  }

  /** What repairing costs: the check's difficulty, the money, the time change. */
  static repairInfo(item) {
    const step = this.step(item);
    if (step === "None") return null;
    const r = item.flags?.starwarsffg?.repair ?? {};
    const price = Math.max(0, Number(item.system?.price?.value) || 0);
    const mult = Math.max(0, Number(r.costMult) || 1) * Math.max(0, 1 + (Number(r.costPct) || 0) / 100);
    return {
      step,
      difficulty: Math.min(5, Math.max(0, DIFFICULTY[step] + n(r.difficulty))),
      cost: Math.ceil((price * COST_PCT[step] / 100) * mult),
      timePct: n(r.timePct),
    };
  }

  /**
   * What damage does on the actor (prepareDerivedData, after Active Effects): armour's defence (and soak at Moderate), never
   * below what the armour itself gives; gear's skills (its Skill rows and its chosen tool skills).
   */
  static applyToActor(actor) {
    const data = actor?.system;
    if (!data?.stats) return;
    for (const item of actor.items ?? []) {
      if (!item.system?.equippable?.equipped) continue;
      const step = this.step(item);
      if (step === "None" || step === "Major") continue;
      if (item.type === "armour") {
        // the armour's own figures: it cannot lose what it never gave
        const ownDefence = Math.max(0, n(item.system?.defence?.adjusted ?? item.system?.defence?.value));
        const ownSoak = Math.max(0, n(item.system?.soak?.adjusted ?? item.system?.soak?.value));
        const def = data.stats.defence;
        if (def && ownDefence > 0) {
          def.melee = Math.max(0, n(def.melee) - 1);
          def.ranged = Math.max(0, n(def.ranged) - 1);
        }
        if (step === "Moderate" && data.stats.soak && ownSoak > 0) data.stats.soak.value = Math.max(0, n(data.stats.soak.value) - 1);
      } else if (item.type === "gear") {
        const keys = new Set(Array.isArray(item.flags?.starwarsffg?.toolSkills) ? item.flags.starwarsffg.toolSkills : []);
        for (const row of Object.values(item.system?.attributes ?? {})) {
          if (!row?.mod) continue;
          if (String(row.modtype ?? "").startsWith("Skill")) keys.add(row.mod);
          else if (characteristicDiceFields[row.modtype]) {
            for (const [key, skill] of Object.entries(data.skills ?? {})) if (skill?.characteristic === row.mod) keys.add(key);
          }
        }
        for (const key of keys) {
          const skill = data.skills?.[key];
          if (!skill) continue;
          if (step === "Minor") skill.setback = n(skill.setback) + 1;
          else skill.difficulty = n(skill.difficulty) + 1;
        }
      }
    }
  }

  /** Whether an item's effects are off: armour or gear damaged past use (Major), or locked for this session. */
  static suppresses(item) {
    return ((item?.type === "armour" || item?.type === "gear") && this.step(item) === "Major") || this.locked(item);
  }

  /** This session's id (helpers/destiny-session.js), or null before the setting exists. */
  static session() {
    try {
      return game.settings.get("starwarsffg", "destinySession")?.session ?? "first";
    } catch (err) {
      return null;
    }
  }

  /** Keeps Disappearing (`flags.starwarsffg.sessionLock`): no use this session until a Destiny Point is spent. */
  static locked(item) {
    if (!item?.flags?.starwarsffg?.sessionLock) return false;
    const session = this.session();
    return Boolean(session) && item.flags.starwarsffg.sessionUnlocked !== session;
  }

  /** Spend the Destiny Point that finds the tool for this session. */
  static async unlock(item) {
    if (!this.locked(item) || !item.isOwner) return;
    const actor = item.parent instanceof Actor ? item.parent : null;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: item.name },
      content: `<p>${escapeHTML(game.i18n.format("SWFFG.ItemDamage.UnlockAsk", { item: item.name }))}</p>`,
      rejectClose: false,
    });
    if (!ok) return;
    try {
      const { payDestiny } = await import("./talent-combat.js");
      if (actor) await payDestiny(actor);
    } catch (err) {
      return ui.notifications.warn(err?.message || game.i18n.localize("SWFFG.GMBridge.NoGM"));
    }
    await item.update({ "flags.starwarsffg.sessionUnlocked": this.session() });
    await this._card(actor, [game.i18n.format("SWFFG.ItemDamage.Unlocked", { item: item.name })]);
  }

  /**
   * A new session (destiny-session.js): locked items lock again (every client prepares the actors holding them again), and
   * the active GM charges Chafing's strain to everyone wearing such armour (`flags.starwarsffg.sessionStrain`).
   */
  static async _newSession() {
    const actors = new Set(game.actors ?? []);
    for (const token of canvas?.tokens?.placeables ?? []) if (token.actor) actors.add(token.actor);
    for (const actor of actors) {
      if (!actor.items?.some((it) => it.flags?.starwarsffg?.sessionLock)) continue;
      actor.reset();
      if (actor.sheet?.rendered) actor.sheet.render();
    }
    if (!game.users.activeGM?.isSelf) return;
    for (const actor of game.actors ?? []) {
      const chafing = actor.items.filter((it) => it.system?.equippable?.equipped && n(it.flags?.starwarsffg?.sessionStrain) > 0);
      if (!chafing.length) continue;
      const amount = chafing.reduce((sum, it) => sum + n(it.flags.starwarsffg.sessionStrain), 0);
      const path = actor.system?.stats?.strain ? "system.stats.strain.value" : "system.stats.wounds.value";
      await actor.update({ [path]: Math.max(0, n(foundry.utils.getProperty(actor, path)) + amount) });
      await this._card(actor, [game.i18n.format("SWFFG.ItemDamage.Chafing", { name: actor.name, n: amount, items: chafing.map((it) => it.name).join(", ") })]);
    }
  }

  /**
   * Ask which of an actor's items: the equipped ones of the types given (all of them for an NPC with nothing equipped).
   * One choice is taken without asking.
   */
  static async pickItem(actor, { types = ["weapon", "armour", "gear"], title = "" } = {}) {
    const all = (actor?.items?.contents ?? []).filter((it) => types.includes(it.type) && this.damageable(it) && this.step(it) !== "Major");
    const equipped = all.filter((it) => it.system?.equippable?.equipped);
    const list = equipped.length || actor?.type === "character" ? equipped : all;
    if (!list.length) return null;
    if (list.length === 1) return list[0];
    const { DialogV2 } = foundry.applications.api;
    const options = list.map((it) => `<option value="${it.id}">${escapeHTML(it.name)} (${escapeHTML(this.label(this.step(it)))})</option>`).join("");
    const id = await DialogV2.prompt({
      window: { title: title || game.i18n.localize("SWFFG.ItemDamage.Pick") },
      content: `<div class="form-group"><label>${escapeHTML(game.i18n.format("SWFFG.ItemDamage.PickHint", { name: actor.name }))}</label><select name="item">${options}</select></div>`,
      ok: { callback: (_e, button) => button.form.elements.item.value },
      rejectClose: false,
    });
    return id ? actor.items.get(id) ?? null : null;
  }

  /** Sunder: "one item the target is wielding", a weapon (shields are weapons), or one of a vehicle's weapons. */
  static pickSunder(actor) {
    return this.pickItem(actor, { types: actor?.type === "vehicle" ? ["shipweapon", "weapon"] : ["weapon"], title: game.i18n.localize("SWFFG.ItemDamage.Sunder") });
  }

  /** Spend Results: the attack's own weapon damaged (Weapon Damaged), or an item the target wields (Sunder). */
  static async fromSpend(message, which, target, weapon, steps = 1) {
    let item = null;
    if (which === "own") item = weapon ?? null;
    else if (target?.actor) item = await this.pickSunder(target.actor);
    if (!item) return { summary: game.i18n.localize("SWFFG.ItemDamage.NoItem") };
    const result = await this.damage(item, steps);
    return { summary: result ? game.i18n.format("SWFFG.ItemDamage.Damaged", { item: item.name, step: this.label(result.to) }) : null };
  }

  /**
   * Repair an item: the Crafting Wizard's repair window when the module offers one, else a Mechanics check by a repairer
   * the user owns, or a GM's repair without a check.
   */
  static async openRepair(item) {
    if (!item || this.step(item) === "None") return;
    if (game.swffgCrafting?.openRepair) return game.swffgCrafting.openRepair(item);
    const info = this.repairInfo(item);
    const repairers = new Map();
    const consider = (a) => {
      if (a?.isOwner && ["character", "nemesis", "rival", "minion"].includes(a.type)) repairers.set(a.uuid, a);
    };
    consider(item.parent);
    consider(game.user.character);
    for (const token of canvas?.tokens?.controlled ?? []) consider(token.actor);
    const options = [...repairers.values()].map((a) => `<option value="${escapeHTML(a.uuid)}">${escapeHTML(a.name)}</option>`).join("");
    const { DialogV2 } = foundry.applications.api;
    const buttons = [];
    if (options) buttons.push({ action: "check", icon: "fa-solid fa-screwdriver-wrench", label: game.i18n.localize("SWFFG.ItemDamage.Check"), default: true, callback: (_e, b) => ({ mode: "check", uuid: b.form.elements.repairer?.value }) });
    if (game.user.isGM) buttons.push({ action: "free", icon: "fa-solid fa-check", label: game.i18n.localize("SWFFG.ItemDamage.Free"), callback: () => ({ mode: "free" }) });
    if (!buttons.length) return ui.notifications.warn(game.i18n.localize("SWFFG.ItemDamage.NoRepairer"));
    const choice = await DialogV2.wait({
      window: { title: game.i18n.format("SWFFG.ItemDamage.RepairTitle", { item: item.name }) },
      content: `<p>${escapeHTML(game.i18n.format("SWFFG.ItemDamage.RepairHint", { step: this.label(info.step), difficulty: info.difficulty, cost: CurrencyManager.format(info.cost) }))}</p>`
        + (options ? `<div class="form-group"><label>${escapeHTML(game.i18n.localize("SWFFG.ItemDamage.Who"))}</label><select name="repairer">${options}</select></div>` : ""),
      buttons,
      rejectClose: false,
    });
    if (!choice || typeof choice !== "object") return;
    if (choice.mode === "free") {
      await this.repair(item);
      return this._card(item.parent instanceof Actor ? item.parent : null, [game.i18n.format("SWFFG.ItemDamage.Restored", { item: item.name })]);
    }
    const repairer = choice.uuid ? await fromUuid(choice.uuid) : null;
    if (repairer) await this.repairCheck(item, repairer);
  }

  /** A damaged item's row on an actor sheet: its step, which opens the repair. */
  static decorateSheet(app, element) {
    const actor = app?.actor ?? app?.document;
    const root = element?.[0] ?? element;
    if (!actor?.items || !root?.querySelectorAll) return;
    for (const row of root.querySelectorAll("li.item[data-item-id]")) {
      const item = actor.items.get(row.dataset.itemId);
      if (this.locked(item) && !row.querySelector(".ffg-lock-badge")) {
        const lock = document.createElement("a");
        lock.className = "ffg-lock-badge";
        lock.title = game.i18n.format("SWFFG.ItemDamage.LockBadge", { item: item.name });
        lock.innerHTML = `<i class="fa-solid fa-lock"></i>`;
        lock.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.unlock(item);
        });
        (row.querySelector(".item-name") ?? row).append(lock);
      }
      const step = this.step(item);
      if (step === "None" || row.querySelector(".ffg-damage-badge")) continue;
      const badge = document.createElement("a");
      badge.className = `ffg-damage-badge ffg-damage-${step.toLowerCase()}`;
      badge.title = game.i18n.format("SWFFG.ItemDamage.Badge", { item: item.name, step: this.label(step) });
      badge.innerHTML = `<i class="fa-solid fa-screwdriver-wrench"></i>`;
      badge.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.openRepair(item);
      });
      (row.querySelector(".item-name") ?? row).append(badge);
    }
  }

  static register() {
    CheckOutcome.define("itemRepair", async ({ actorUuid, itemUuid, cost }, { ffg }) => {
      const [repairer, item] = await Promise.all([fromUuid(actorUuid), fromUuid(itemUuid)]);
      return repairer && item ? this._repairResult(item, repairer, cost, ffg) : false;
    });
    Hooks.on("renderActorSheetFFG", (app, element) => this.decorateSheet(app, element));
    let last = this.session();
    Hooks.on("updateSetting", (setting) => {
      if (setting?.key !== "starwarsffg.destinySession") return;
      const now = this.session();
      if (now === last) return;
      last = now;
      this._newSession().catch((err) => CONFIG.logger?.warn?.("Item rules: the new session's rules failed", err));
    });
  }

  static async _card(actor, lines) {
    if (!lines.length) return;
    await ChatMessage.create({
      speaker: actor ? ChatMessage.getSpeaker({ actor }) : ChatMessage.getSpeaker(),
      content: `<div class="ffg-item-damage-card">${lines.map((l) => `<p>${escapeHTML(l)}</p>`).join("")}</div>`,
    });
  }

  /**
   * Repair with a check: the repairer's Mechanics at the repair's difficulty; a success repairs and the parts are paid by
   * the item's owner (the repairer pays nothing). The roll's callback is handed `{success, message}`.
   */
  static async repairCheck(item, repairer, { onDone = null, pay = true } = {}) {
    const info = this.repairInfo(item);
    if (!info || !repairer) return;
    const DiceHelpers = (await import("./dice-helpers.js")).default;
    const skills = repairer.system?.skills ?? {};
    const key = Object.keys(skills).find((k) => /^mechanics$/i.test(k)) ?? "Mechanics";
    const rolled = await DiceHelpers.assemblePool({ actorData: repairer.system, baseSkillKey: key, baseDifficulty: info.difficulty });
    const label = game.i18n.localize(skills[key]?.label ?? key);
    await DiceHelpers.displayRollDialog(
      await repairer.sheet.getData(), rolled.dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${label}`, rolled.label ?? key,
      { name: label, type: "skill" }, game.i18n.format("SWFFG.ItemDamage.RepairFlavor", { item: item.name }), undefined,
      {
        outcome: { type: "itemRepair", data: { actorUuid: repairer.uuid, itemUuid: item.uuid, cost: pay ? info.cost : 0 } },
        onRolled: async (message, roll, success) => onDone?.({ success: Boolean(success), message, roll }),
      }
    );
  }

  /** What a repair check came to. @returns {Promise<boolean>} whether it succeeded */
  static async _repairResult(item, repairer, price, ffg) {
    // net already: a Triumph's success and a Despair's failure are counted in it
    const success = n(ffg.success) > 0;
    const owner = item.parent instanceof Actor ? item.parent : null;
    const lines = [];
    if (success) {
      await this.repair(item);
      lines.push(game.i18n.format("SWFFG.ItemDamage.Repaired", { item: item.name, name: repairer.name }));
      // what the owner has on the sheet, when it is less than the parts cost (vehicles have no money)
      const cost = price && owner?.isOwner && owner.system?.currency
        ? Math.min(price, Math.floor(CurrencyManager.totalValue(owner) + 1e-9)) : 0;
      if (cost > 0) {
        await CurrencyManager.deduct(owner, cost);
        lines.push(game.i18n.format("SWFFG.ItemDamage.Paid", { name: owner.name, cost: CurrencyManager.format(cost) }));
      }
    } else lines.push(game.i18n.format("SWFFG.ItemDamage.RepairFailed", { item: item.name, name: repairer.name }));
    await this._card(owner, lines);
    return success;
  }
}
