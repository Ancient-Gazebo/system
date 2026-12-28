/**
 * Apply Blast: the damage of an activated Blast quality, dealt to everyone it reaches in one go.
 *
 * Blast is bought on Spend Results (helpers/weapon-qualities.js): 2 advantage on a hit, 3 on a miss.
 * Once it has been, the attack card's Apply Blast button opens a dialog listing who it reaches:
 *   - on a hit, every token engaged with the original target (not the target itself, which took the
 *     attack's hit), for the Blast rating + the attack's uncanceled successes;
 *   - on a miss, the original target and every token engaged with it, for the Blast rating alone.
 * Friend or foe alike: every row starts ticked and the GM unticks whoever it should not reach. Tokens
 * the user has targeted are listed too, for a scene whose positions do not show who is engaged.
 *
 * A minion group (and a vehicle group) takes Blast per member (table ruling): each member soaks it on
 * its own, so the group suffers (damage - soak) x members. When the group is the original target of
 * a hit, the member the attack hit is the original target: Blast reaches the others (members - 1).
 * Pierce and Breach lower soak as they do for the attack (ruling), with the scale rules of Apply Damage.
 *
 * Hit The Deck is asked for while the dialog is open, and unticks whoever gets out (helpers/block-prompt.js).
 *
 * Who may apply it follows Apply Damage (the GM, or anyone on an adversary's attack, see
 * playersMayApply), and a player applying an adversary's Blast sees only their own characters.
 */
import { ApplyDamage, scaleProfile, resolveHitDamage } from "./apply-damage.js";
import WeaponQualities from "./weapon-qualities.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { attackTarget, ownTargetsOnly } from "./attack-target.js";
import { isVehicleGroup } from "./minions.js";
import RangeBands from "./range-bands.js";
import { strainTrack } from "./status-effects.js";
import Ramming from "./ramming.js";
import { escapeHTML } from "./html.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import TalentAutomation from "./talent-automation.js";
import { blastDefence } from "./gear-rules.js";
import ForceEffects from "./force-effects.js";
import BlockPrompt from "./block-prompt.js";
import TalentMisc from "./talent-misc.js";

const OPTION_IDS = { primary: "quality-blast", second: "quality2-blast" };
const SUPPORTED = ["character", "nemesis", "rival", "minion", "vehicle"];
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Blast.${key}`, data) : game.i18n.localize(`SWFFG.Blast.${key}`));

export default class Blast {
  /**
   * Open dialogs by message id, so repeated clicks cannot stack them: a repeated click brings the open
   * one to the front, as Apply Damage does (one left behind another window looked like a dead button).
   */
  static _open = new Map();

  /** @returns {("primary"|"second")[]} the weapons of the attack whose Blast was activated */
  static activated(message) {
    const history = message?.flags?.starwarsffg?.spend?.history ?? [];
    return Object.entries(OPTION_IDS)
      .filter(([, id]) => history.some((entry) => entry?.option === id))
      .map(([weapon]) => weapon);
  }

  static mayUse(message) {
    return WeaponQualities.enabled && ApplyDamage.mayUse(message);
  }

  /**
   * Called from the renderChatMessageHTML hook: the card draws the button whenever the weapon has
   * Blast; it stays only once Blast has been activated, for those who may apply it.
   */
  static bindChatMessage(message, html) {
    const root = html?.[0] ?? html;
    const button = root?.querySelector?.(".ffg-apply-blast");
    if (!button) return;
    if (!this.mayUse(message) || !this.activated(message).length) button.remove();
  }

  /** A click on the card's button (caught page-wide, see attack-card-buttons.js). */
  static click(message) {
    if (!this.mayUse(message)) return;
    if (!this.activated(message).length) {
      ui.notifications.warn(t("NotActivated"));
      return;
    }
    return this.show(message);
  }

  /** The weapon whose Blast to apply: asked when both weapons of a two-weapon attack activated theirs. */
  static async _pickWeapon(message) {
    const weapons = this.activated(message);
    if (weapons.length < 2) return weapons[0] ?? null;
    const name = (weapon) => WeaponQualities.attackContext(message, weapon)?.name ?? weapon;
    const choice = await DialogV2.wait({
      window: { title: t("WhichWeapon") },
      render: (_event, dialog) => this._open.set(message.id, dialog),
      content: `<p>${escapeHTML(t("WhichWeaponHint"))}</p>`,
      buttons: weapons.map((weapon, index) => ({ action: weapon, label: name(weapon), default: index === 0 })),
      rejectClose: false,
    });
    return weapons.includes(choice) ? choice : null;
  }

  /** @returns {?TokenDocument} the token the attack was made against */
  static originalTarget(message) {
    for (const uuid of message?.flags?.starwarsffg?.attack?.targets ?? []) {
      try {
        const token = fromUuidSync(uuid);
        if (token?.actor) return token;
      } catch (err) {
        // a token from a scene since deleted
      }
    }
    return attackTarget(message);
  }

  /** @returns {number} members of a group still standing, or 0 for an actor that is not a group */
  static members(actor) {
    if (actor?.type === "minion") return Math.max(0, Number(actor.system.quantity?.value) || 0);
    if (isVehicleGroup(actor)) return Math.max(0, Number(actor.system.group?.operational) || 0);
    return 0;
  }

  /** The track a target suffers this weapon's damage on, and its label. */
  static _track(actor, itemData) {
    const vehicle = actor.type === "vehicle";
    const strain = WeaponQualities.defaultDamagePool(itemData, vehicle) === "strain";
    if (vehicle) {
      return strain
        ? { path: "system.stats.systemStrain.value", label: game.i18n.localize("SWFFG.VehicleHullStrain") }
        : { path: "system.stats.hullTrauma.value", label: game.i18n.localize("SWFFG.VehicleHullTrauma") };
    }
    // minions, rivals, and anyone whose strain threshold is switched off suffer strain as wounds
    if (strain && ["character", "nemesis"].includes(actor.type) && strainTrack(actor, true) === "strain") {
      return { path: "system.stats.strain.value", label: game.i18n.localize("SWFFG.Strain") };
    }
    return { path: "system.stats.wounds.value", label: game.i18n.localize("SWFFG.Wounds") };
  }

  /**
   * Everyone the Blast may reach, each as a row of the dialog.
   * @returns {{token: TokenDocument, actor: Actor, group: boolean, count: number, soak: number, vehicle: boolean, original: boolean, engaged: boolean, attacker: boolean}[]}
   */
  static candidates(message, original, hit) {
    const ownOnly = ownTargetsOnly(message);
    // a vehicle's ram (helpers/ramming.js) reaches people and creatures only
    const ram = Boolean(Ramming.of(message));
    const allowed = (token) =>
      !!token?.actor &&
      SUPPORTED.includes(token.actor.type) &&
      (!ram || Ramming.allowedTarget(token.actor)) &&
      (!ownOnly || token.isOwner || token.actor.isOwner) &&
      (game.user.isGM || !token.hidden);
    const rows = new Map();
    const add = (token, engaged, band = null) => {
      if (!allowed(token) || rows.has(token.uuid)) return;
      const actor = token.actor;
      const isOriginal = token.uuid === original?.uuid;
      const members = this.members(actor);
      const group = members > 0 || actor.type === "minion" || isVehicleGroup(actor);
      // the hit took the original target; a group's other members are engaged with it
      if (isOriginal && hit && !group) return;
      const count = group ? Math.max(0, members - (isOriginal && hit ? 1 : 0)) : 1;
      if (group && count <= 0) return;
      const vehicle = actor.type === "vehicle";
      const soak = vehicle ? Number(actor.system.stats?.armour?.value) || 0 : Number(actor.system.stats?.soak?.value) || 0;
      const attacker = token.id === message.speaker?.token || (token.actorLink && token.actorId === message.speaker?.actor);
      rows.set(token.uuid, { token, actor, group, count, soak, vehicle, original: isOriginal, engaged, band, attacker });
    };

    if (original) add(original, false);
    // every token engaged with the original target, on its scene; within short range with Master
    // Demolitionist bought on Spend Results (helpers/talent-attacks.js)
    const reach = this.reach(message);
    const scene = original?.parent;
    if (original && scene) {
      for (const token of scene.tokens) {
        if (token.id === original.id) continue;
        try {
          const band = RangeBands.measure(original, token).band;
          if (reach.includes(band)) add(token, true, band);
        } catch (err) {
          // a token that cannot be measured is simply not listed; it can still be targeted
        }
      }
    }
    // and whoever the user has targeted
    for (const token of game.user.targets ?? []) add(token.document, false);
    return [...rows.values()];
  }

  /** The range bands the explosion reaches: engaged, or short as well once Master Demolitionist is bought. */
  static reach(message) {
    const history = message?.flags?.starwarsffg?.spend?.history ?? [];
    return history.some((entry) => entry?.option === "talent-master-demolitionist") ? ["engaged", "short"] : ["engaged"];
  }

  /** Selective Detonation: how many the attacker may leave out of the explosion. */
  static excluded(message) {
    return (message?.flags?.starwarsffg?.spend?.history ?? []).filter((entry) => entry?.option === "talent-selective-detonation").length;
  }

  /** Open the dialog for an attack whose Blast was activated. */
  static async show(message) {
    if (this._open.has(message.id)) {
      this._open.get(message.id)?.bringToFront?.();
      return;
    }
    this._open.set(message.id, null);
    try {
      const weapon = await this._pickWeapon(message);
      if (!weapon) return;
      await this._dialog(message, weapon);
    } finally {
      this._open.delete(message.id);
    }
  }

  static async _dialog(message, weapon) {
    const context = WeaponQualities.attackContext(message, weapon);
    const itemData = weapon === "second" ? message.rolls?.find((r) => r?.twoWeapon)?.twoWeapon?.data : message.rolls?.[0]?.data;
    const rank = Number(context?.qualities?.blast?.rank) || 0;
    if (!context || !itemData || rank <= 0) {
      ui.notifications.warn(t("NoBlast"));
      return;
    }
    // Spend Results only lets Blast be bought on a miss at the miss price; a weapon that hit adds its successes
    const hit = Boolean(context.hit);
    const successes = hit ? Number(context.damageSuccesses) || 0 : 0;
    // Powerful Blast's extra damage (helpers/talent-automation.js)
    const bonus = TalentAutomation.blastBonus(TalentAutomation.attacker(message), itemData);
    const original = this.originalTarget(message);
    const rows = this.candidates(message, original, hit);
    if (!rows.length) {
      ui.notifications.warn(t("NoTargets"));
      return;
    }
    // got out of it with Hit The Deck when the hit's damage was applied (helpers/hit-talents.js)
    const deckOut = message.flags?.starwarsffg?.deckOut ?? [];
    for (const row of rows) row.out = deckOut.includes(row.token.uuid);
    // Protect, and what committed dice take off every hit (helpers/force-effects.js)
    for (const row of rows) Object.assign(row, { protect: ForceEffects.protections(row.actor)[0] ?? null, reduction: ForceEffects.reduction(row.actor) });
    // a flak vest, soak against ion ... (helpers/gear-rules.js)
    for (const row of rows) {
      const gear = blastDefence(row.actor, itemData, this._track(row.actor, itemData).path.includes("strain"));
      row.soak += gear.soak;
      row.reduction += gear.less;
      row.gear = gear.names;
    }
    const personal = scaleProfile(itemData, false);
    const applied = message.flags?.starwarsffg?.blastApplied?.[weapon];

    const rowHtml = rows
      .map((row, index) => {
        const tags = [row.original ? t("Original") : "", row.engaged ? (row.band === "short" ? game.i18n.localize("SWFFG.TalentAttacks.Blast.InShort") : t("Engaged")) : "", !row.original && !row.engaged ? t("Targeted") : "", row.attacker ? t("Attacker") : "", row.out ? "Hit The Deck" : "", ...row.gear].filter(Boolean).join(", ");
        const count = row.group
          ? `<input type="number" name="count-${index}" value="${row.count}" min="0" style="width:3.5em;" title="${escapeHTML(t("CountHint"))}" />`
          : "";
        return `<tr data-row="${index}">
          <td><input type="checkbox" name="use-${index}" ${row.out ? "" : "checked"} /></td>
          <td>${escapeHTML(row.token.name)}<br><small>${escapeHTML(tags)}</small>${row.protect ? `<br><label><input type="checkbox" name="protect-${index}" checked /> <small>${escapeHTML(game.i18n.format("SWFFG.ForceEffects.Damage.Protect", { name: row.protect.name, count: row.protect.amount }))}</small></label>` : ""}</td>
          <td>${count}</td>
          <td><input type="number" name="soak-${index}" value="${row.soak}" min="0" style="width:3.5em;" title="${escapeHTML(row.vehicle ? t("ArmourHint") : t("SoakHint"))}" /></td>
          <td class="ffg-blast-takes" style="text-align:right;"></td>
        </tr>`;
      })
      .join("");

    const content = `
      ${applied ? `<p style="margin:0 0 6px; color:#b5651d;"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHTML(t("AlreadyApplied"))}</p>` : ""}
      <p style="margin:0 0 6px;"><i class="fa-solid fa-circle-info"></i> ${escapeHTML(t(hit ? "HintHit" : "HintMiss", { target: original?.name ?? "?" }))}</p>
      ${this.reach(message).includes("short") ? `<p style="margin:0 0 6px;"><i class="fa-solid fa-bomb"></i> ${escapeHTML(game.i18n.localize("SWFFG.TalentAttacks.Blast.Short"))}</p>` : ""}
      ${this.excluded(message) ? `<p style="margin:0 0 6px;"><i class="fa-solid fa-user-slash"></i> ${escapeHTML(game.i18n.format("SWFFG.TalentAttacks.Blast.Selective", { count: this.excluded(message) }))}</p>` : ""}
      <div style="display:grid; grid-template-columns: 1fr 4.5em 1fr 4.5em 1fr 4.5em; gap:4px 6px; align-items:center; margin-bottom:6px;">
        <label>${escapeHTML(t("Damage"))}:</label>
        <input type="number" name="damage" value="${rank + successes + bonus}" min="0" title="${escapeHTML(t("DamageHint", { rank, successes }) + (bonus ? ` ${game.i18n.format("SWFFG.TalentAutomation.PowerfulBlast", { count: bonus })}` : ""))}" />
        <label>${escapeHTML(game.i18n.localize("SWFFG.Pierce"))}:</label>
        <input type="number" name="pierce" value="${personal.pierceRanks}" min="0" />
        <label>${escapeHTML(t("Breach"))}:</label>
        <input type="number" name="breach" value="${personal.breachRanks}" min="0" />
      </div>
      <table class="ffg-blast-table" style="width:100%;">
        <thead><tr><th></th><th>${escapeHTML(t("Target"))}</th><th>${escapeHTML(t("Members"))}</th><th>${escapeHTML(t("Soak"))}</th><th style="text-align:right;">${escapeHTML(t("Takes"))}</th></tr></thead>
        <tbody>${rowHtml}</tbody>
      </table>`;

    const read = (root) => {
      const num = (name, fallback = 0) => Math.max(0, parseInt(root.querySelector(`[name="${name}"]`)?.value, 10) || fallback);
      const damage = num("damage");
      const pierce = num("pierce");
      const breach = num("breach");
      return rows.map((row, index) => {
        const use = Boolean(root.querySelector(`[name="use-${index}"]`)?.checked);
        const count = row.group ? num(`count-${index}`) : 1;
        const soak = num(`soak-${index}`);
        const profile = scaleProfile(itemData, row.vehicle);
        // against a vehicle only Breach cuts Armour; otherwise Breach is worth 10 soak per rank
        const cut = row.vehicle ? breach : pierce + 10 * breach;
        const protect = row.protect && root.querySelector(`[name="protect-${index}"]`)?.checked ? row.protect : null;
        const each = resolveHitDamage(damage, soak, cut, profile, row.reduction + (protect ? protect.amount : 0));
        return { ...row, protect, use, count, soakUsed: soak, each, total: each.applied * count, damage, track: this._track(row.actor, itemData) };
      });
    };
    const paint = (root) => {
      for (const [index, row] of read(root).entries()) {
        const cell = root.querySelector(`tr[data-row="${index}"] .ffg-blast-takes`);
        if (!cell) continue;
        cell.textContent = row.group ? t("TakesGroup", { each: row.each.applied, count: row.count, total: row.total }) : `${row.total}`;
        cell.style.opacity = row.use ? "1" : "0.45";
      }
    };

    let submitted = false;
    let callOff = null;
    const askTheDeck = (root) => BlockPrompt.attachBlast(root, {
      rows,
      itemData,
      attacker: message.speaker?.alias ?? "",
      weapon: context.name,
      spare: (uuids) => {
        for (const [index, row] of rows.entries()) {
          const box = uuids.includes(row.token.uuid) ? root.querySelector(`[name="use-${index}"]`) : null;
          if (box) box.checked = false;
        }
        paint(root);
      },
    });
    await DialogV2.wait({
      window: { title: t("Title", { weapon: context.name }) },
      position: { width: 520 },
      content,
      render: (_event, dialog) => {
        this._open.set(message.id, dialog);
        const root = dialog.element;
        paint(root);
        callOff ??= askTheDeck(root);
        root.addEventListener("input", () => paint(root));
        root.addEventListener("change", () => paint(root));
      },
      buttons: [
        {
          action: "apply",
          icon: "fas fa-explosion",
          label: t("Apply"),
          default: true,
          callback: async (_event, _button, dialog) => {
            if (submitted) return;
            submitted = true;
            // applied without waiting: an answer now would be too late
            callOff?.();
            await this._apply(message, weapon, context, read(dialog.element));
          },
        },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.ApplyDamage.Cancel") },
      ],
      rejectClose: false,
    }).finally(() => callOff?.());
  }

  /** Deal the damage, post one card for everyone, and keep the arithmetic for the Damage Breakdown menu. */
  static async _apply(message, weapon, context, rows) {
    const chosen = rows.filter((row) => row.use && row.count > 0);
    if (!chosen.length) return;
    const publicLines = [];
    const details = [];
    let felled = null;
    for (const row of chosen) {
      try {
        if (row.total > 0) {
          const ok = await applyToTargetActor(row.actor, { type: "damage", path: row.track.path, delta: row.total });
          if (!ok) continue;
          if (TalentMisc.tookDown(row.actor, row.total, row.track.path.includes("strain") ? "strain" : "wounds")) felled ??= row.token;
        }
      } catch (err) {
        CONFIG.logger?.warn?.("Blast: could not apply the damage", err);
        ui.notifications.warn(game.i18n.format("SWFFG.Blast.Failed", { target: row.token.name }));
        continue;
      }
      const data = { target: row.token.name, total: row.total, track: row.track.label, each: row.each.applied, count: row.count };
      if (row.protect) {
        const used = await ForceEffects.useProtect(row.actor, row.protect, { incoming: row.each.scaledDamage, attacker: null }).catch(() => []);
        publicLines.push(...used.map((line) => `<p><i class="fa-solid fa-shield-halved"></i> ${escapeHTML(line)}</p>`));
      }
      publicLines.push(`<p>${game.i18n.format(row.group ? "SWFFG.Blast.PublicGroup" : "SWFFG.Blast.Public", Object.fromEntries(Object.entries(data).map(([k, v]) => [k, escapeHTML(String(v))])))}</p>`);
      details.push(
        `<p>${escapeHTML(
          game.i18n.format(row.group ? "SWFFG.Blast.Breakdown" : "SWFFG.Blast.BreakdownSingle", {
            target: row.token.name,
            damage: row.each.scaledDamage,
            soak: row.soakUsed,
            effective: row.each.effectiveSoak,
            each: row.each.applied,
            count: row.count,
            total: row.total,
          })
        )}</p>`
      );
    }
    if (!publicLines.length) return;
    const speaker = message.speaker ?? ChatMessage.getSpeaker();
    const title = `<div class="ffg-blast-title"><i class="fa-solid fa-explosion"></i> ${escapeHTML(t("CardTitle", { weapon: context.name }))}</div>`;
    await ChatMessage.create({
      speaker,
      content: `<div class="ffg-blast-card">${title}${publicLines.join("")}</div>`,
      flags: { [game.system.id]: { damageBreakdown: { speaker, content: details.join("") } } },
    });
    // Bloodlust, Army of One, No Witnesses: once for the whole blast
    if (felled) await TalentMisc.felled(message, felled);
    if (message.canUserModify?.(game.user, "update")) {
      try {
        await message.update({ [`flags.starwarsffg.blastApplied.${weapon}`]: true });
      } catch (err) {
        CONFIG.logger?.debug?.("Blast: could not mark the attack", err);
      }
    }
  }
}
