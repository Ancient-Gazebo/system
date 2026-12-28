/**
 * Talent Rerolls (Talent Automation, tier A of the compendium survey): a "Talent Reroll" entry on a roll
 * card's right-click menu for the talents that reroll a check. Only the talents that fit the check are
 * listed, and only for a character that has them; one already used this period is left out for a player
 * (a GM sees it and is asked to confirm, as with the Talent Use Tracking buttons).
 *
 *   Natural Athlete ... Natural Trooper   once per session, a check with one of the talent's skills
 *                                          (Natural Mystic: a check with Force dice)
 *   Something to Prove                    once per session, a failed check: 4 strain, healed again if
 *                                          the reroll succeeds
 *   Quick Witted                          once per session, a failed Deception / Stealth check: rerolled
 *                                          with Cool, the difficulty kept
 *   The Sum of All Knowledge              once per encounter, a failed Knowledge check: rerolled with
 *                                          another Knowledge skill, the difficulty increased twice
 *   Inspiring Figure                      once per session, an ally's failed check within medium range:
 *                                          4 strain to the character with the talent
 *
 * The reroll is the same pool (dice/reroll.js), with the skill's own dice swapped in for the two that
 * change skill. It is posted with the old card's speaker and visibility; the old card is marked replaced
 * (`destinyRerolledAs`, which Spend Results and the other card tools already honour, plus
 * `talentRerolledAs`), through the active GM when the user cannot write to it.
 */
import { buildReroll, rerollFlags } from "../dice/reroll.js";
import SpendResults from "./spend-results.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import RangeBands from "./range-bands.js";
import { chargeStrain, mayUse, payDestiny, slug, stampUse } from "./talent-combat.js";
import TalentReactions from "./talent-reactions.js";
import TalentVeterans from "./talent-veterans.js";
import DestinySession from "./destiny-session.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML } from "./html.js";
import CheckOutcome from "../dice/check-outcome.js";

const { DialogV2 } = foundry.applications.api;

const MARK_QUERY = "starwarsffg.talentRerollMark";
const FLAG = "talentReroll";
const REPLACED = "talentRerolledAs";

/** The Natural talents and the skills (normalized key prefixes) they reroll. */
const NATURAL = {
  "Natural Athlete": ["athletics", "coordination"],
  "Natural Blademaster": ["melee"],
  "Natural Brawler": ["brawl", "melee"],
  "Natural Champion": ["leadership", "lightsaber"],
  "Natural Charmer": ["charm", "deception"],
  "Natural Commando": ["rangedlight", "stealth"],
  "Natural Doctor": ["medicine"],
  "Natural Driver": ["pilotingplanetary", "gunnery"],
  "Natural Enforcer": ["coercion", "streetwise"],
  "Natural Hunter": ["perception", "vigilance"],
  "Natural Instructor": ["discipline", "leadership"],
  "Natural Leader": ["cool", "leadership"],
  "Natural Marksman": ["rangedlight", "rangedheavy"],
  "Natural Merchant": ["streetwise", "negotiation"],
  "Natural Mystic": ["force"],
  "Natural Negotiator": ["cool", "negotiation"],
  "Natural Operator": ["pilotingplanetary", "pilotingspace"],
  "Natural Outdoorsman": ["resilience", "survival"],
  "Natural Pilot": ["pilotingspace", "pilotingplanetary", "gunnery"],
  "Natural Programmer": ["computers", "astrogation"],
  "Natural Rogue": ["skulduggery", "stealth"],
  "Natural Scholar": ["knowledge"],
  "Natural Tinkerer": ["mechanics"],
  "Natural Trooper": ["gunnery", "rangedheavy"],
};

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentRerolls.${key}`, data) : game.i18n.localize(`SWFFG.TalentRerolls.${key}`));

/** The chat message a context-menu entry was opened on. */
function messageFrom(li) {
  return game.messages.get(li?.dataset?.messageId) ?? null;
}

export default class TalentRerolls {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /* -------------------------------------------- */
  /*  The check                                   */
  /* -------------------------------------------- */

  /** The skill key a card was rolled with: the recorded one, else read back from its flavor line. */
  static skillOf(message, actor) {
    const recorded = message?.flags?.starwarsffg?.check?.skill;
    const skills = actor?.system?.skills ?? {};
    if (recorded && skills[recorded]) return recorded;
    const flavor = normalize(message?.flavor);
    let best = null;
    for (const [key, skill] of Object.entries(skills)) {
      const label = normalize(skill?.label ? game.i18n.localize(skill.label) : key);
      if (label && flavor.includes(label) && (!best || label.length > best.length)) best = { key, length: label.length };
    }
    return best?.key ?? null;
  }

  /** Whether a roll has Force dice (a Force power check, for Natural Mystic). */
  static _hasForce(roll) {
    return (roll?.terms ?? []).some((term) => term?.constructor?.DENOMINATION === "f" && Number(term.number) > 0);
  }

  /** @returns {?string} why a card cannot be talent-rerolled at all */
  static _problem(message) {
    const roll = SpendResults.roll(message);
    if (!roll?.hasFFG) return "NoRoll";
    if (message.flags?.core?.initiativeRoll) return "Initiative";
    if (message.flags?.starwarsffg?.destinyRerolledAs) return "Replaced";
    if (!SpendResults.rollerActor(message)) return "NoActor";
    return null;
  }

  /**
   * The rerolls a user may make on a card.
   * @returns {{key: string, talent: string, kind: string, actor: Actor, used: boolean, strain?: number, mode?: string}[]}
   */
  static available(message, user = game.user) {
    if (!this.enabled || !message || message.isContentVisible === false || this._problem(message)) return [];
    const roll = SpendResults.roll(message);
    const roller = SpendResults.rollerActor(message);
    const failed = !((Number(roll.ffg?.success) || 0) > 0);
    const skill = this.skillOf(message, roller);
    const kind = normalize(skill);
    const force = this._hasForce(roll);
    const out = [];
    const used = (actor, talent, period) => TalentUses.enabled && TalentUses.used(actor, slug(talent), period);
    const push = (entry) => {
      if (entry.used && !user.isGM) return;
      out.push(entry);
    };

    if (SpendResults.canSpend(user, message)) {
      for (const [talent, skills] of Object.entries(NATURAL)) {
        if (talentRanks(roller, talent) <= 0) continue;
        const fits = skills.includes("force") ? force : Boolean(kind) && skills.some((prefix) => kind.startsWith(prefix));
        if (fits) push({ key: slug(talent), talent, kind: "natural", actor: roller, period: "session", used: used(roller, talent, "session") });
      }
      if (failed && talentRanks(roller, "Something to Prove") > 0) push({ key: "something-to-prove", talent: "Something to Prove", kind: "prove", actor: roller, period: "session", strain: 4, used: used(roller, "Something to Prove", "session") });
      if (failed && ["deception", "stealth"].includes(kind) && talentRanks(roller, "Quick Witted") > 0 && this._skillKey(roller, "Cool")) {
        push({ key: "quick-witted", talent: "Quick Witted", kind: "quickWitted", actor: roller, period: "session", used: used(roller, "Quick Witted", "session") });
      }
      if (failed && kind.startsWith("knowledge") && talentRanks(roller, "The Sum of All Knowledge") > 0 && this._knowledge(roller, skill).length) {
        push({ key: "the-sum-of-all-knowledge", talent: "The Sum of All Knowledge", kind: "sumOfKnowledge", actor: roller, period: "encounter", used: used(roller, "The Sum of All Knowledge", "encounter") });
      }
    }

    // Lateral Thinking: a defender forces a successful check at it to be rerolled (helpers/talent-reactions.js)
    for (const entry of TalentReactions.rerollEntries(message, roller, user)) push(entry);

    // Encouraging Words (Supreme): the assisted check again, with the character's Charm or Leadership (helpers/talent-veterans.js)
    const encouraging = failed ? TalentVeterans.rerollEntry(message, user) : null;
    if (encouraging) push(encouraging);

    // Inspiring Figure: an ally's character with the talent, near enough, lets the roller try again
    if (failed) {
      for (const figure of this._figures(message, roller, user)) {
        push({ key: `inspiring-figure:${figure.uuid}`, talent: "Inspiring Figure", kind: "inspiring", actor: figure, period: "session", strain: 4, used: used(figure, "Inspiring Figure", "session") });
      }
    }
    return out;
  }

  /** Characters with Inspiring Figure the user controls, allied to the roller and within medium range. */
  static _figures(message, roller, user) {
    const rollerToken = SpendResults.rollerToken(message);
    const rollerPlaceable = rollerToken?.object ?? null;
    const bands = ["engaged", "short", "medium"];
    const found = new Map();
    for (const token of canvas?.tokens?.placeables ?? []) {
      const actor = token.actor;
      if (!actor || actor.uuid === roller?.uuid || talentRanks(actor, "Inspiring Figure") <= 0) continue;
      if (!user.isGM && !actor.testUserPermission(user, "OWNER")) continue;
      if (rollerToken && token.document.disposition !== rollerToken.disposition) continue;
      // too far, when both are on the map to measure
      if (rollerPlaceable && !bands.includes(RangeBands.measure(token, rollerPlaceable)?.band)) continue;
      found.set(actor.uuid, actor);
    }
    return [...found.values()];
  }

  static _skillKey(actor, name) {
    const skills = actor?.system?.skills ?? {};
    if (skills[name]) return name;
    const wanted = normalize(name);
    return Object.keys(skills).find((key) => normalize(key) === wanted || normalize(game.i18n.localize(skills[key]?.label ?? "")) === wanted) ?? null;
  }

  /** The actor's Knowledge skills other than the one rolled. */
  static _knowledge(actor, except) {
    return Object.keys(actor?.system?.skills ?? {}).filter((key) => normalize(key).startsWith("knowledge") && key !== except);
  }

  /** The positive dice a skill rolls: the higher of characteristic and ranks, the lower upgraded. */
  static _positive(actor, skillKey) {
    const skill = actor?.system?.skills?.[skillKey];
    const characteristic = Math.max(0, Number(actor?.system?.characteristics?.[skill?.characteristic]?.value) || 0);
    const rank = Math.max(0, Number(skill?.rank) || 0);
    const proficiency = Math.min(characteristic, rank);
    return { proficiency, ability: Math.max(characteristic, rank) - proficiency };
  }

  /* -------------------------------------------- */
  /*  Rerolling                                   */
  /* -------------------------------------------- */

  /** Pick a reroll (when more than one fits), confirm, and make it. */
  static async prompt(message) {
    const entries = this.available(message);
    if (!entries.length) return;
    const describe = (entry) => {
      const parts = [entry.kind === "inspiring" ? t("Label.Inspiring", { name: entry.actor.name }) : entry.kind === "lateral" ? t("Label.Lateral", { name: entry.actor.name }) : entry.talent];
      if (entry.strain) parts.push(t("Label.Strain", { count: entry.strain }));
      if (entry.used) parts.push(t("Label.Used"));
      return parts.join(" - ");
    };
    const knowledge = this._knowledge(SpendResults.rollerActor(message), this.skillOf(message, SpendResults.rollerActor(message)));
    const roller = SpendResults.rollerActor(message);
    const skillSelect = entries.some((entry) => entry.kind === "sumOfKnowledge")
      ? `<div class="form-group" data-for="the-sum-of-all-knowledge"><label>${escapeHTML(t("Ask.Knowledge"))}</label><select name="skill">${knowledge.map((key) => `<option value="${escapeHTML(key)}">${escapeHTML(game.i18n.localize(roller.system.skills[key]?.label ?? key))}</option>`).join("")}</select></div>`
      : "";
    const result = await DialogV2.prompt({
      window: { title: t("Title"), icon: "fa-solid fa-rotate" },
      classes: ["dialog", "starwarsffg"],
      content: `<p class="notes">${escapeHTML(t("Ask.Which"))}</p>
        <div class="form-group"><select name="entry" style="width:100%;">${entries.map((entry) => `<option value="${escapeHTML(entry.key)}">${escapeHTML(describe(entry))}</option>`).join("")}</select></div>${skillSelect}`,
      ok: { label: t("Confirm"), icon: "fa-solid fa-rotate", callback: (_event, button) => ({ key: button.form.elements.entry.value, skill: button.form.elements.skill?.value ?? null }) },
      rejectClose: false,
    });
    if (!result?.key) return;
    const entry = entries.find((candidate) => candidate.key === result.key);
    if (!entry) return;
    try {
      await this.reroll(message, entry, { skill: result.skill });
    } catch (err) {
      console.error("Star Wars FFG | Talent Reroll failed", err);
      ui.notifications.error(t("Errors.Failed"));
    }
  }

  /**
   * Make a reroll.
   * @param {ChatMessage} message
   * @param {object} entry          one of {@link available}
   * @param {{skill: ?string}} [choice]  The Sum of All Knowledge's skill
   */
  static async reroll(message, entry, { skill = null } = {}) {
    if (this._problem(message)) return ui.notifications.warn(t("Errors.Replaced"));
    if (entry.used && !(await mayUse(entry.actor, entry.talent, entry.period))) return;
    const original = SpendResults.roll(message);
    const roller = SpendResults.rollerActor(message);
    let adjust = null;
    let skillLabel = null;
    if (entry.kind === "quickWitted" || entry.kind === "sumOfKnowledge") {
      const key = entry.kind === "quickWitted" ? this._skillKey(roller, "Cool") : skill;
      if (!key || !roller.system?.skills?.[key]) return ui.notifications.warn(t("Errors.NoSkill"));
      const positive = this._positive(roller, key);
      skillLabel = game.i18n.localize(roller.system.skills[key]?.label ?? key);
      adjust = (pool) => {
        pool.proficiency = positive.proficiency;
        pool.ability = positive.ability;
        // The Sum of All Knowledge: the difficulty increased twice
        if (entry.kind === "sumOfKnowledge") pool.difficulty += 2;
      };
    }

    if (entry.kind === "encouraging") {
      const positive = this._positive(entry.actor, entry.skill);
      skillLabel = game.i18n.localize(entry.actor.system.skills[entry.skill]?.label ?? entry.skill);
      adjust = (pool) => {
        pool.proficiency = positive.proficiency;
        pool.ability = positive.ability;
      };
    }

    // Lateral Thinking: a Destiny Point, unless the roller is a droid
    let paid = null;
    if (entry.destiny) paid = await payDestiny(entry.actor);
    const reroll = buildReroll(original, { adjust });
    await reroll.evaluate();
    const tag = t("Tag", { talent: entry.talent });
    // a reroll of a reroll replaces the earlier tag rather than stacking a second one
    const tagStart = t("Tag", { talent: "\u0000" }).split("\u0000")[0];
    const escaped = tagStart.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const base = (message.flavor ?? "").replace(new RegExp(`\\s*\\(${escaped}[^)]*\\)`, "g"), "");
    const flavor = skillLabel ? `${game.i18n.localize("SWFFG.Rolling")} ${skillLabel}... (${tag})` : base ? `${base} (${tag})` : tag;
    const data = {
      user: game.user.id,
      author: game.user.id,
      speaker: message.speaker,
      flavor,
      flags: { starwarsffg: { ...rerollFlags(message), [FLAG]: { of: message.id, talent: entry.talent, by: entry.actor.uuid, userId: game.user.id }, ...(message.flags?.starwarsffg?.check ? { check: skillLabel ? { ...message.flags.starwarsffg.check, skill: entry.kind === "quickWitted" ? this._skillKey(roller, "Cool") : entry.kind === "encouraging" ? this._skillKey(roller, entry.skill) ?? entry.skill : skill } : message.flags.starwarsffg.check } : {}) } },
    };
    const draft = await reroll.toMessage(data, { create: false });
    draft.updateSource({ whisper: (message.whisper ?? []).map((user) => user?.id ?? user).filter(Boolean), blind: Boolean(message.blind) });
    const created = await ChatMessage.implementation.create(draft.toObject());
    if (!created) return;

    await this._markReplaced(message, created);
    await CheckOutcome.replay(message, created);
    await stampUse(entry.actor, entry.talent, entry.period);
    const lines = [entry.kind === "lateral" ? t("Done.Lateral", { name: entry.actor.name, roller: roller.name }) : t("Done.Rerolled", { name: roller.name, talent: entry.talent })];
    if (paid) lines.push(DestinySession.spentText(paid.side, paid.pool));
    if (entry.strain) {
      const track = await chargeStrain(entry.actor, entry.strain);
      lines.push(t(track === "wounds" ? "Done.StrainWounds" : "Done.Strain", { name: entry.actor.name, count: entry.strain }));
    }
    // Something to Prove: a success heals the 4 strain again
    if (entry.kind === "prove" && (Number(reroll.ffg?.success) || 0) > 0) {
      const track = strainTrack(entry.actor, false);
      const value = Number(entry.actor.system?.stats?.[track]?.value) || 0;
      const heal = Math.min(4, value);
      if (track && heal > 0) {
        await applyToTargetActor(entry.actor, { type: "damage", path: `system.stats.${track}.value`, delta: -heal });
        lines.push(t("Done.ProveHealed", { name: entry.actor.name, count: heal }));
      }
    }
    const content = `<div class="ffg-spend-card">${lines.map((line) => `<div class="ffg-spend-card-auto"><i class="fa-solid fa-rotate"></i> ${escapeHTML(line)}</div>`).join("")}</div>`;
    const card = { speaker: message.speaker, content };
    const whisper = (message.whisper ?? []).map((user) => user?.id ?? user).filter(Boolean);
    if (whisper.length) card.whisper = whisper;
    await ChatMessage.create(card);
  }

  /** Mark the old card replaced: here when the user may write to it, else through the active GM. */
  static async _markReplaced(message, created) {
    const update = { "flags.starwarsffg.destinyRerolledAs": created.id, [`flags.starwarsffg.${REPLACED}`]: created.id };
    if (message.isOwner) return message.update(update);
    const gm = game.users.activeGM;
    if (!gm) return;
    try {
      await gm.query(MARK_QUERY, { messageId: message.id, rerollId: created.id }, { timeout: 10000 });
    } catch (err) {
      CONFIG.logger?.warn?.("Talent Reroll: the GM could not mark the old card", err);
    }
  }

  /** The GM's side of {@link _markReplaced}: only for a reroll the asking user made of that card. */
  static async _onMarkQuery({ messageId, rerollId } = {}, { user } = {}) {
    const message = game.messages.get(messageId);
    const reroll = game.messages.get(rerollId);
    const flag = reroll?.flags?.starwarsffg?.[FLAG];
    if (!message || !flag || flag.of !== messageId || (reroll.author?.id ?? reroll.author) !== user?.id) return false;
    if (message.flags?.starwarsffg?.destinyRerolledAs) return false;
    await message.update({ "flags.starwarsffg.destinyRerolledAs": rerollId, [`flags.starwarsffg.${REPLACED}`]: rerollId });
    return true;
  }

  /* -------------------------------------------- */
  /*  Chat                                        */
  /* -------------------------------------------- */

  /** The reroll card says which talent made it. Called from the system's chat render hook. */
  static bindChatMessage(message, html) {
    const flag = message?.flags?.starwarsffg?.[FLAG];
    if (!flag || message.isContentVisible === false) return;
    const content = (html?.[0] ?? html)?.querySelector?.(".message-content");
    if (!content || content.querySelector(".ffg-talent-reroll-strip")) return;
    const strip = document.createElement("div");
    strip.className = "ffg-destiny-reroll-strip ffg-talent-reroll-strip";
    strip.innerHTML = `<i class="fa-solid fa-rotate"></i> <span><strong>${escapeHTML(t("Tag", { talent: flag.talent ?? "" }))}</strong></span>`;
    content.append(strip);
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** The menu entry; the chat log collects them before `ready`, so this runs at init. */
  static registerContextMenu() {
    Hooks.on("getChatMessageContextOptions", (_app, options) => {
      const visible = (li) => {
        try {
          return this.available(messageFrom(li)).length > 0;
        } catch (err) {
          CONFIG.logger?.warn?.("Talent Reroll: could not check a message", err);
          return false;
        }
      };
      const open = (li) => {
        const message = messageFrom(li);
        if (message) this.prompt(message);
      };
      const label = game.i18n.localize("SWFFG.TalentRerolls.MenuEntry");
      options.push({ label, icon: '<i class="fa-solid fa-rotate"></i>', visible, onClick: (_event, li) => open(li) });
    });
  }

  /** The GM query. Call at ready. */
  static register() {
    CONFIG.queries ??= {};
    CONFIG.queries[MARK_QUERY] = (data, options) => this._onMarkQuery(data, options);
  }
}
