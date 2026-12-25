/**
 * Characteristic special abilities (house rule, under the Talent Automation toggle): a player character with
 * 3 or more in a characteristic may use that characteristic's abilities, once per session per
 * characteristic, plus once more for each rating above 3. The table keeps each characteristic's options in
 * one ability item ("Agility Special Ability"), so a characteristic has ONE pool of uses that all of its
 * options draw on. The options the text limits to once per session "regardless" (Agility's miss,
 * Willpower's one below) keep that cap of their own on top, and a stakeout is once per place or character.
 *
 *   Brawn      a Destiny Point: boost dice equal to Brawn on a Brawn-based check (the roll dialog's Talents
 *              panel). Once per encounter (the option's `period`, stamped by Talent Use Tracking), on top of
 *              the session's uses.
 *   Agility    three maneuvers this round (the Pilot's limit goes up, the strain is paid as usual); a
 *              Destiny Point: the attack that hit misses (once per session; on the card after Apply Damage,
 *              which gives the damage back, or from the Pilot); a Destiny Point: supersede the narration.
 *   Intellect  recall knowledge; read an NPC's next move; a Destiny Point: deduce an item or program.
 *   Cunning    a stakeout (once per place or character per session); a Destiny Point: the power players, and
 *              another for a contact; a Destiny Point: a cover story.
 *   Willpower  a Destiny Point: left one below the exceeded threshold (once per session; on the card after
 *              Apply Damage, or from the Pilot); frighten a minion group (a Destiny Point: a rival) with less
 *              Discipline than the character's Coercion; a gut feeling.
 *   Presence   shift a target's disposition one step (a Destiny Point for a hostile one or a nemesis); Cool
 *              for the next initiative; a Destiny Point: know a guy.
 *
 * The uses are in `flags.starwarsffg.characteristicUses` `{session, used, once, places}`, by the session id
 * Start New Session changes (helpers/destiny-session.js).
 */
import DestinySession from "./destiny-session.js";
import TalentAutomation from "./talent-automation.js";
import { encounterLifetime, marker, payDestiny, postLines, targetsOf } from "./talent-combat.js";
import { mark, rankOf } from "./talent-tactics.js";
import { rewriteRoll } from "./talent-reactions.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { activeCombat } from "./combat-turns.js";
import { escapeHTML } from "./html.js";

const { DialogV2 } = foundry.applications.api;

const FLAG = "characteristicUses";
const DISPOSITION_QUERY = "starwarsffg.characteristicDisposition";
const MINIMUM = 3;
export const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];

export const CMARK = Object.freeze({
  threeManeuvers: "talent-ca-three-maneuvers",
  fleeing: "talent-ca-fleeing",
  cool: "talent-ca-cool",
});

const ICON = {
  Agility: "fa-solid fa-person-running",
  Intellect: "fa-solid fa-brain",
  Cunning: "fa-solid fa-eye",
  Willpower: "fa-solid fa-fist-raised",
  Presence: "fa-solid fa-handshake",
};

/** What each characteristic's button offers. Brawn's one option is a tick box in the roll dialog. */
const OPTIONS = {
  Agility: [{ key: "threeManeuvers" }, { key: "miss", destiny: true, once: true }, { key: "supersede", destiny: true }],
  Intellect: [{ key: "recall" }, { key: "nextMove" }, { key: "deduce", destiny: true }],
  Cunning: [{ key: "recon", place: true }, { key: "powerPlayers", destiny: true, contact: true }, { key: "coverStory", destiny: true }],
  Willpower: [{ key: "oneBelow", destiny: true, once: true }, { key: "frighten" }, { key: "gutFeeling" }],
  Presence: [{ key: "disposition" }, { key: "cool" }, { key: "knowAGuy", destiny: true }],
};

const t = (key, data) => (data ? game.i18n.format(`SWFFG.CharacteristicAbilities.${key}`, data) : game.i18n.localize(`SWFFG.CharacteristicAbilities.${key}`));
const label = (characteristic) => game.i18n.localize(CONFIG.FFG?.characteristics?.[characteristic]?.label ?? characteristic);
const sessionId = () => DestinySession.state().session ?? "first";
const rating = (actor, characteristic) => Math.max(0, Math.trunc(Number(actor?.system?.characteristics?.[characteristic]?.value)) || 0);

/** The characteristic a roll dialog's check uses right now, its dropdowns included. */
export function checkCharacteristic(app, actor, skill) {
  const selection = app?._profileSelection ?? {};
  const skills = actor?.system?.skills ?? {};
  return selection.characteristic || skills[selection.skill || skill]?.characteristic || null;
}

export default class CharacteristicAbilities {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /* -------------------------------------------- */
  /*  Uses                                        */
  /* -------------------------------------------- */

  /** This session's record; an older session's counts for nothing. */
  static record(actor) {
    const stored = actor?.flags?.starwarsffg?.[FLAG];
    const current = stored?.session === sessionId() ? stored : null;
    // every key written out: a flag update merges, so an earlier session's counts would survive otherwise
    return {
      session: sessionId(),
      used: Object.fromEntries(CHARACTERISTICS.map((key) => [key, Math.max(0, Math.trunc(Number(current?.used?.[key])) || 0)])),
      once: { miss: Boolean(current?.once?.miss), oneBelow: Boolean(current?.once?.oneBelow) },
      places: Array.isArray(current?.places) ? [...current.places] : [],
    };
  }

  /** @returns {{max: number, used: number, left: number}} */
  static uses(actor, characteristic) {
    if (actor?.type !== "character") return { max: 0, used: 0, left: 0 };
    const value = rating(actor, characteristic);
    const max = value >= MINIMUM ? 1 + (value - MINIMUM) : 0;
    const used = this.record(actor).used[characteristic] ?? 0;
    return { max, used, left: Math.max(0, max - used) };
  }

  /** Whether an option may be used without the GM waiving a limit. */
  static available(actor, characteristic, { once = null } = {}) {
    if (!this.enabled) return false;
    return this.uses(actor, characteristic).left > 0 && !(once && this.record(actor).once[once]);
  }

  static async spend(actor, characteristic, { once = null, place = null } = {}) {
    if (!actor?.isOwner) return;
    const record = this.record(actor);
    record.used[characteristic] = (record.used[characteristic] ?? 0) + 1;
    if (once) record.once[once] = true;
    if (place) record.places.push(place);
    await actor.update({ [`flags.starwarsffg.${FLAG}`]: record });
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static handles(key) {
    return String(key ?? "").startsWith("ca-");
  }

  static pilotEntries(actor) {
    if (!this.enabled || actor?.type !== "character") return [];
    return Object.keys(OPTIONS)
      .map((characteristic) => ({ characteristic, ...this.uses(actor, characteristic) }))
      .filter((entry) => entry.max > 0)
      .map(({ characteristic, max, left }) => ({
        key: `ca-${characteristic}`,
        talent: `${characteristic} Special Ability`,
        label: t("Pilot.Label", { characteristic: label(characteristic), left, max }),
        icon: ICON[characteristic],
        tooltip: t("Pilot.Hint", { characteristic: label(characteristic) }),
        used: left <= 0,
        active: characteristic === "Agility" && !!marker(actor, CMARK.threeManeuvers),
      }));
  }

  static async run(actor, fullKey) {
    const characteristic = String(fullKey).replace(/^ca-/, "");
    const options = OPTIONS[characteristic];
    if (!options || !this.enabled) return;
    const { max, left } = this.uses(actor, characteristic);
    if (!max) return;
    if (!left) {
      const text = t("Errors.NoUses", { name: actor.name, characteristic: label(characteristic) });
      if (!game.user.isGM) return ui.notifications.warn(text);
      const again = await DialogV2.confirm({ window: { title: t("Title", { characteristic: label(characteristic) }) }, content: `<p>${escapeHTML(text)} ${escapeHTML(t("UseAnyway"))}</p>`, rejectClose: false });
      if (again !== true) return;
    }
    const record = this.record(actor);
    const spent = (option) => Boolean(option.once && record.once[option.key]);
    const first = options.find((option) => !spent(option)) ?? options[0];
    const rows = options
      .map((option) => {
        const gone = spent(option) && !game.user.isGM;
        const notes = [option.destiny ? t("CostsDestiny") : "", spent(option) ? t("UsedThisSession") : ""].filter(Boolean).join(", ");
        return `<label style="display:grid;grid-template-columns:auto 1fr;gap:0.2em 0.5em;align-items:start;${gone ? "opacity:0.5;" : ""}">
          <input type="radio" name="option" value="${option.key}" ${option === first ? "checked" : ""} ${gone ? "disabled" : ""} />
          <span><strong>${escapeHTML(t(`Option.${option.key}.Label`))}</strong>${notes ? ` <em>(${escapeHTML(notes)})</em>` : ""}<br><small>${escapeHTML(t(`Option.${option.key}.Hint`))}</small></span>
        </label>`;
      })
      .join("");
    const contact = options.some((option) => option.contact)
      ? `<label style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="contact" /> ${escapeHTML(t("Contact"))}</label>`
      : "";
    const choice = await DialogV2.prompt({
      window: { title: t("Title", { characteristic: label(characteristic) }) },
      classes: ["dialog", "starwarsffg"],
      position: { width: 460 },
      content: `<p class="notes">${escapeHTML(t("Left", { left, max }))}</p>
        <div style="display:flex;flex-direction:column;gap:0.5em;">${rows}</div>${contact}
        <div class="form-group"><label>${escapeHTML(t("Details"))}</label><input type="text" name="details" maxlength="200" /></div>`,
      ok: {
        label: t("Use"),
        callback: (_event, button) => {
          const form = button.form;
          return { option: form.querySelector("input[name=option]:checked")?.value ?? null, details: String(form.elements.details?.value ?? "").trim(), contact: Boolean(form.elements.contact?.checked) };
        },
      },
      rejectClose: false,
    });
    const option = options.find((entry) => entry.key === choice?.option);
    if (!option) return;
    return this.use(actor, characteristic, option, { details: choice.details, contact: choice.contact && option.contact });
  }

  /** Use one option: checked, then paid for, then done. */
  static async use(actor, characteristic, option, { details = "", contact = false } = {}) {
    const speaker = ChatMessage.getSpeaker({ actor });
    const lines = [];
    let place = null;
    let destiny = option.destiny ? 1 : 0;
    let after = null;
    switch (option.key) {
      case "threeManeuvers":
        if (!activeCombat()) return ui.notifications.warn(t("Errors.NoCombat"));
        after = () => mark(actor, { key: CMARK.threeManeuvers, name: t("Marker.ThreeManeuvers"), img: "icons/svg/wingfoot.svg", life: { thisRound: true } });
        break;
      case "miss": {
        const message = this._lastHit(actor);
        if (!message) return ui.notifications.warn(t("Errors.NoHit"));
        after = () => rewriteRoll(message, "agilityMiss", actor.uuid);
        break;
      }
      case "recon": {
        if (!details) return ui.notifications.warn(t("Errors.NoPlace"));
        place = details.toLowerCase();
        if (this.record(actor).places.includes(place)) {
          const text = t("Errors.SamePlace", { place: details });
          if (!game.user.isGM) return ui.notifications.warn(text);
          const again = await DialogV2.confirm({ window: { title: t(`Option.${option.key}.Label`) }, content: `<p>${escapeHTML(text)} ${escapeHTML(t("UseAnyway"))}</p>`, rejectClose: false });
          if (again !== true) return;
        }
        break;
      }
      case "powerPlayers":
        if (contact) destiny += 1;
        break;
      case "oneBelow":
        if (!this._exceeded(actor).length) return ui.notifications.warn(t("Errors.NotExceeded"));
        after = () => this._oneBelow(actor);
        break;
      case "frighten": {
        const target = this._oneTarget(actor);
        if (!target) return;
        const foe = target.actor;
        if (!["minion", "rival"].includes(foe.type)) return ui.notifications.warn(t("Errors.FrightenWho"));
        if (rankOf(foe, "Discipline") >= rankOf(actor, "Coercion")) return ui.notifications.warn(t("Errors.TooBrave", { name: target.name }));
        if (foe.type === "rival") destiny = 1;
        after = () => applyToTargetActor(foe, { type: "status", status: { key: CMARK.fleeing, name: t("Marker.Fleeing", { name: actor.name }), img: "icons/svg/terror.svg", flags: encounterLifetime() } });
        lines.push(t("Done.frighten", { name: actor.name, target: target.name }));
        break;
      }
      case "disposition": {
        const target = this._oneTarget(actor);
        if (!target) return;
        const { NEUTRAL, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
        const from = target.document.disposition;
        if (![NEUTRAL, HOSTILE].includes(from)) return ui.notifications.warn(t("Errors.AlreadyFriendly", { name: target.name }));
        if (from === HOSTILE || !["minion", "rival"].includes(target.actor.type)) destiny = 1;
        after = () => this._shift(actor, target.document);
        lines.push(t("Done.disposition", { name: actor.name, target: target.name, to: t(from === HOSTILE ? "Neutral" : "Friendly") }));
        break;
      }
      case "cool":
        after = () => mark(actor, { key: CMARK.cool, name: t("Marker.Cool"), img: "icons/svg/d20-highlight.svg", life: { session: true } });
        break;
    }

    // the Destiny Points first: with too few in the pool nothing else happens
    const side = DestinySession.side(actor);
    if (destiny > 0 && DestinySession.pool()[side] < destiny) return ui.notifications.warn(DestinySession.emptyReason(side) ?? t("Errors.TwoDestiny"));
    let paid = null;
    for (let i = 0; i < destiny; i++) paid = await payDestiny(actor);
    await this.spend(actor, characteristic, { once: option.once ? option.key : null, place });
    await after?.();
    if (!lines.length) lines.push(t(`Done.${option.key}`, { name: actor.name }));
    if (contact) lines.push(t("Done.contact"));
    if (details) lines.push(details);
    if (paid) lines.push(DestinySession.spentText(paid.side, paid.pool));
    const { left, max } = this.uses(actor, characteristic);
    lines.push(t("LeftCard", { characteristic: label(characteristic), left, max }));
    return postLines(lines, { speaker, icon: ICON[characteristic] ?? "fa-solid fa-star" });
  }

  static _oneTarget(actor) {
    const targets = targetsOf(actor);
    if (targets.length === 1) return targets[0];
    ui.notifications.warn(t("Errors.OneTarget"));
    return null;
  }

  /** The latest attack in the log that hit this actor and nobody else (a miss for one is not a miss for all). */
  static _lastHit(actor) {
    for (const message of [...(game.messages?.contents ?? [])].slice(-60).reverse()) {
      const targets = message.flags?.starwarsffg?.attack?.targets ?? [];
      if (targets.length !== 1 || fromUuidSync(targets[0], { strict: false })?.actor?.uuid !== actor.uuid) continue;
      const roll = message.rolls?.find?.((entry) => entry?.ffg && typeof entry.ffg === "object");
      // the newest attack at the character is the one it answers: an older hit has been taken already
      return Number(roll?.ffg?.success) > 0 ? message : null;
    }
    return null;
  }

  /** The tracks past their threshold. */
  static _exceeded(actor) {
    const stats = actor?.system?.stats ?? {};
    return ["wounds", "strain"].filter((track) => Number(stats[track]?.max) > 0 && Number(stats[track]?.value) > Number(stats[track].max));
  }

  static async _oneBelow(actor) {
    const update = {};
    for (const track of this._exceeded(actor)) update[`system.stats.${track}.value`] = Math.max(0, Number(actor.system.stats[track].max) - 1);
    // ffgNotDown: they never went down (helpers/last-stand.js)
    if (Object.keys(update).length) await actor.update(update, { ffgNotDown: true });
  }

  /** One step friendlier: the token is the GM's, so a player asks the active GM. */
  static async _shift(actor, tokenDocument) {
    if (tokenDocument.isOwner) return this._shiftLocal(tokenDocument);
    const gm = game.users.activeGM;
    if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    return gm.query(DISPOSITION_QUERY, { actorUuid: actor.uuid, tokenUuid: tokenDocument.uuid }, { timeout: 10000 });
  }

  static async _shiftLocal(tokenDocument) {
    const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
    const from = tokenDocument.disposition;
    if (from < HOSTILE || from >= FRIENDLY) return false;
    await tokenDocument.update({ disposition: from + 1 });
    return true;
  }

  /* -------------------------------------------- */
  /*  Checks, turns, initiative                   */
  /* -------------------------------------------- */

  /** Brawn: the Talents panel's tick box, shown while the check uses Brawn. */
  static options({ app, actor, skill, add }) {
    if (!this.available(actor, "Brawn")) return;
    const boost = rating(actor, "Brawn");
    const { left, max } = this.uses(actor, "Brawn");
    add({
      key: "ca-brawn",
      talent: "Brawn Special Ability",
      label: t("Roll.Brawn", { count: boost, left, max }),
      destiny: true,
      period: "encounter",
      characteristicUse: "Brawn",
      visible: (dialog) => checkCharacteristic(dialog, actor, skill) === "Brawn",
      apply: (pool) => (pool.boost += boost),
    });
  }

  /** Agility: the Pilot's maneuver limit while three maneuvers are declared. */
  static maxManeuvers(actor) {
    return this.enabled && marker(actor, CMARK.threeManeuvers) ? 3 : 0;
  }

  /** Presence: Cool for this initiative, used up by it. @returns {Promise<?string>} a note */
  static async initiative(actor, skill) {
    if (!this.enabled || !marker(actor, CMARK.cool) || !/cool/i.test(String(skill))) return null;
    await applyToTargetActor(actor, { type: "remove-marker", key: CMARK.cool });
    return t("Marker.Cool");
  }

  /* -------------------------------------------- */
  /*  After Apply Damage                          */
  /* -------------------------------------------- */

  /** What the target may answer the hit with, as rows of the reactions card (helpers/talent-reactions.js). */
  static damageRows(message, { target }) {
    const actor = target?.actor;
    const rows = [];
    if (!this.enabled || actor?.type !== "character") return rows;
    if (this.available(actor, "Agility", { once: "miss" })) rows.push({ reaction: "ca-miss", actorUuid: actor.uuid, label: t("Card.miss", { name: target.name }) });
    if (this._exceeded(actor).length && this.available(actor, "Willpower", { once: "oneBelow" })) rows.push({ reaction: "ca-oneBelow", actorUuid: actor.uuid, label: t("Card.oneBelow", { name: target.name }) });
    return rows;
  }

  /** A click on one of those rows. @returns {Promise<string[]|false>} the lines to post, or false when nothing was done */
  static async react(row, actor, data) {
    const key = String(row.reaction).replace(/^ca-/, "");
    const characteristic = key === "miss" ? "Agility" : "Willpower";
    if (!this.available(actor, characteristic, { once: key })) {
      ui.notifications.warn(t("Errors.NoUses", { name: actor.name, characteristic: label(characteristic) }));
      return false;
    }
    if (key === "oneBelow" && !this._exceeded(actor).length) {
      ui.notifications.warn(t("Errors.NotExceeded"));
      return false;
    }
    const paid = await payDestiny(actor);
    await this.spend(actor, characteristic, { once: key });
    const lines = [t(`Done.${key}`, { name: actor.name })];
    if (key === "miss") {
      // the damage goes back; an attack on several targets still stands for the others
      const track = data.pool === "strain" ? "strain" : "wounds";
      if (data.wounds > 0) await actor.update({ [`system.stats.${track}.value`]: Math.max(0, (Number(actor.system.stats?.[track]?.value) || 0) - data.wounds) }, { ffgNotDown: true });
      const source = game.messages.get(data.sourceMessageId);
      if (source && (source.flags?.starwarsffg?.attack?.targets ?? []).length <= 1) await rewriteRoll(source, "agilityMiss", actor.uuid).catch(() => null);
      lines.push(t("Done.missUndone", { count: data.wounds }));
    } else await this._oneBelow(actor);
    lines.push(DestinySession.spentText(paid.side, paid.pool));
    return lines;
  }

  /** Call once at ready. */
  static register() {
    CONFIG.queries ??= {};
    CONFIG.queries[DISPOSITION_QUERY] = async ({ actorUuid, tokenUuid } = {}, { user } = {}) => {
      const actor = actorUuid ? await fromUuid(actorUuid) : null;
      const token = tokenUuid ? await fromUuid(tokenUuid) : null;
      // only for a character the asking player owns, with the Presence for it
      if (!actor || !token || !user || !actor.testUserPermission?.(user, "OWNER") || this.uses(actor, "Presence").max < 1) throw new Error("Not allowed");
      return this._shiftLocal(token);
    };
  }
}
