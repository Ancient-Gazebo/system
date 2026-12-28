/**
 * Prompts for the talents used once an attack has hit (their own toggle, enableBlockPrompts, under Talent Automation).
 *
 * They are used "when the character suffers a hit", so when Apply Damage opens. Its window opens at once, and whoever
 * plays the character that was hit is asked meanwhile:
 *
 *   the user applying damage  {@link BlockPrompt.attach}: lines over the window's Block / Deflect fields. They wait for the
 *                             answers and carry them out; Apply can be pressed without waiting. Where this user plays the
 *                             character as well, a line has a button instead.
 *   the defender's client     {@link BlockPrompt._answer}: one dialog with all the character has against this hit
 *
 *   Block, Deflect            the character hit, or the one guarding it when that one may Block for it (PcAbilities.blocker).
 *                             Whether what they hold can Block is the table's call. Fills in the window's fields
 *   Apply Damage's tick boxes Heroic Resilience, Stronger Than Flesh (Supreme); a vehicle's Hold Together and Barrel Roll,
 *                             asked of the crew member (TalentReactions.damageTalents). Ticks them
 *   Body Guard (Improved), Lead From the Back    somebody else takes the hit: the window moves to them, which asks them in turn
 *   Unyielding, Hit The Deck  a move, made and paid for on the defender's client when it answers (helpers/hit-talents.js)
 *
 * Apply Blast asks everybody it reaches about Hit The Deck ({@link BlockPrompt.attachBlast}) and unticks who gets out.
 *
 * What changes the damage is paid with the damage by Apply Damage, so a question called off costs nothing. Asked: whom the
 * Dodge prompt would ask (DefensePrompt.responder).
 */
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import Traits from "./traits.js";
import GearRules from "./gear-rules.js";
import DefensePrompt from "./defense-prompt.js";
import HitTalents, { DECK, LEAD, TAKE, UNYIELDING, UNYIELDING_STRAIN } from "./hit-talents.js";
import { skillKind } from "./talent-combat.js";
import { incapacitated } from "./pc-forms.js";
import { strainTrack } from "./status-effects.js";
import { escapeHTML } from "./html.js";

const { DialogV2 } = foundry.applications.api;

const QUERY = "starwarsffg.blockPrompt";
const SOCKET = "system.starwarsffg";
const CANCEL_EVENT = "ffgBlockCancel";
const WAIT_MS = 60000;
const STRAIN = 3;

const t = (key, data) => (data ? game.i18n.format(`SWFFG.BlockPrompt.${key}`, data) : game.i18n.localize(`SWFFG.BlockPrompt.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const trackLabel = (actor) => game.i18n.localize(strainTrack(actor, true) === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain");

/** The names of all a holder may use, for a waiting line. */
function namesOf(offers) {
  return [offers.block?.talent, ...(offers.ticks ?? []).map((tick) => tick.talent), offers.take && TAKE, offers.lead?.length && LEAD, offers.unyielding && UNYIELDING, offers.deck && DECK].filter(Boolean);
}

export default class BlockPrompt {
  static get enabled() {
    return TalentAutomation.enabled && game.settings.get("starwarsffg", "enableBlockPrompts");
  }

  /** Questions on this client's screen: id -> the dialog. */
  static _open = new Map();
  static _cancelled = new Set();
  /** Actor uuid -> the encounter this user does not want to be asked about it in. */
  static _muted = new Map();

  /**
   * What an actor may Block or Deflect a hit with.
   * @param {?Actor} actor
   * @param {object} itemData  the weapon copy the attack card embeds
   * @returns {?{talent: string, value: number, unarmed: boolean, bareHanded: boolean}} value: the damage it takes off;
   *   unarmed: has Unarmed Block; bareHanded: with no weapon equipped, so probably using it
   */
  static talentOf(actor, itemData, attacker = null) {
    if (!actor || actor.type === "vehicle" || incapacitated(actor) || itemData?.flags?.starwarsffg?.ram) return null;
    const kind = skillKind(itemData?.system?.skill?.value ?? itemData?.system?.skill);
    const talent = kind === "melee" ? "Block" : kind === "ranged" ? "Deflect" : null;
    // a Flickerphase Blade cannot be blocked
    if (!talent || (talent === "Block" && GearRules.noParry(itemData))) return null;
    const has = (name) => talentRanks(actor, name) > 0;
    const value = has(`${talent} (Supreme)`) ? 7 : has(`${talent} (Improved)`) ? 5 : has(talent) ? 4 : 0;
    if (!value) return null;
    const unarmed = talent === "Block" && has("Unarmed Block");
    const bareHanded = unarmed && !actor.items.some((item) => item.type === "weapon" && item.system?.equippable?.equipped);
    return { talent, value, unarmed, bareHanded, less: (talent === "Deflect" ? Math.min(2, GearRules.saber(actor).reflectStrain) : 0) - Traits.dearerBlock(attacker, talent, itemData) };
  }

  /* -------------------------------------------- */
  /*  The side applying the damage                */
  /* -------------------------------------------- */

  /** The place for the lines: before an element of the window. */
  static _place(root, before) {
    if (!before || root.querySelector(".ffg-block-line")) return null;
    const line = document.createElement("div");
    line.className = "ffg-block-line";
    before.before(line);
    return line;
  }

  static _row(line, text) {
    const row = document.createElement("div");
    row.className = "ffg-dodge-wait";
    row.innerHTML = `<i class="fa-solid fa-shield-halved"></i> <span>${escapeHTML(text)}</span>`;
    line.append(row);
    return row;
  }

  static _button(row, label, click) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (button.disabled) return;
      button.disabled = true;
      try {
        await click();
      } finally {
        button.disabled = false;
      }
    });
    row.append(button);
    return button;
  }

  /** Whether this user answers for an actor: its own, or as a GM whatever no player at the table plays. */
  static _isMine(user) {
    return !user || user.isSelf || (user.isGM && game.user.isGM);
  }

  /** Take every open question off the other screens. */
  static _callOff(questions, except = null) {
    for (const question of questions) {
      if (question === except || question.done) continue;
      question.done = true;
      if (question.user.isSelf) this._withdraw(question.id);
      else game.socket.emit(SOCKET, { event: CANCEL_EVENT, id: question.id });
    }
  }

  /** Put a question to another user. `carryOut` gets the answer and returns the line's new text. */
  static _question(line, questions, user, holder, data, carryOut) {
    const question = { id: foundry.utils.randomID(), user, done: false, only: namesOf(data.offers).length === 1 ? (data.offers.block ? "block" : data.offers.take ? "take" : null) : null };
    questions.push(question);
    const row = this._row(line, t("Waiting", { name: holder.name, talent: namesOf(data.offers).join(", ") }));
    row.classList.add("waiting");
    const text = row.querySelector("span");
    user
      .query(QUERY, { ...data, id: question.id }, { timeout: WAIT_MS + 5000 })
      .then(async (answer) => {
        if (question.done) return;
        question.done = true;
        text.textContent = answer ? (await carryOut(answer, question)) || t("Declines", { name: holder.name }) : t("NoAnswer", { name: holder.name });
      })
      .catch((err) => {
        CONFIG.logger?.warn?.("Hit prompt: no answer", err);
        if (!question.done) text.textContent = t("NoAnswer", { name: holder.name });
        question.done = true;
      })
      .finally(() => row.classList.remove("waiting"));
    return question;
  }

  /**
   * Put the lines over Apply Damage's Block / Deflect fields, and ask whoever plays the defenders.
   * @param {HTMLElement} root  the Apply Damage window
   * @param {object} hit
   * @param {ChatMessage} hit.message
   * @param {TokenDocument} hit.token  the token hit
   * @param {Actor} hit.actor
   * @param {?Actor} hit.guard     who may Block for it
   * @param {object} hit.itemData
   * @param {string} hit.attacker  the attacker's name
   * @param {?Actor} hit.attackerActor
   * @param {number} hit.hits
   * @param {boolean} hit.partial  these hits are only part of the attack, whose card keeps its target when they move
   * @param {object[]} hit.ticks   the window's defence talents (TalentReactions.damageTalents)
   * @param {?object} hit.interception  Peerless Interception's changes (helpers/signature-rules.js)
   * @param {function(number): {incoming: number, applied: number}} hit.preview  one hit's damage before soak and what lands,
   *   for an amount blocked
   * @param {function(TokenDocument, boolean): Promise<void>} hit.moveHit  take the window to another token, with the whole
   *   attack or one hit of it
   * @returns {?function(): void} calls the questions off
   */
  static attach(root, { message, token, actor, guard, itemData, attacker, attackerActor, hits, partial, ticks, interception, preview, moveHit }) {
    if (!this.enabled) return null;
    const holders = this._holders({ token, actor, guard, itemData, attackerActor, ticks });
    if (!holders.length) return null;
    const line = this._place(root, root?.querySelector('select[name="block"]')?.parentElement);
    if (!line) return null;

    const questions = [];
    let blockedBy = null;
    const plain = preview(0);
    // the hits in the window now: it may have been changed since it opened
    const current = () => nat(root.querySelector('[name="hits"]')?.value) || 1;
    // a hit blocked leaves nothing to ask about it: a second blocker never, a guard only while there are other hits
    const blocked = (uses) => questions.filter((entry) => entry.only === "block" || (entry.only === "take" && uses >= current()));
    const cost = (unarmed, less = 0) => STRAIN - (unarmed ? 1 : 0) - less;
    const fill = (holder, uses, unarmed) => {
      const set = (field, value) => {
        const input = root.querySelector(`[name="${field}"]`);
        if (input) input.value = String(value);
      };
      set("block", holder.offers.block.value);
      set("blockUses", uses);
      set("strainPerUse", cost(unarmed, holder.offers.block.less));
      set("blockBy", holder.guard ? "guard" : "");
      blockedBy = holder;
    };
    const payload = (holder, offers) => {
      const extra = holder.guard ? null : interception;
      return {
        actorUuid: holder.actor.uuid,
        name: holder.name,
        ally: holder.actor.uuid === actor.uuid ? null : token.name,
        attacker,
        weapon: itemData.name ?? "",
        hits,
        incoming: plain.incoming,
        plain: plain.applied,
        vehicle: actor.type === "vehicle",
        offers: {
          ...offers,
          block: offers.block
            ? {
                ...offers.block,
                value: offers.block.value + nat(extra?.extra),
                blocked: preview(offers.block.value + nat(extra?.extra)).applied,
                // Peerless Interception: only the first use in a round costs any
                uses: extra?.strain ? (extra.free ? 0 : 1) : null,
              }
            : null,
          ticks: (offers.ticks ?? []).map(({ key, talent, label }) => ({ key, talent, label })),
        },
      };
    };
    const carryOut = async (holder, answer, question = null) => {
      if (answer.lead || answer.take) {
        // the hit goes to somebody else, so nothing asked about it here matters any more
        const lead = Boolean(answer.lead);
        const to = lead ? fromUuidSync(answer.lead, { strict: false }) : holder.token?.document;
        const all = lead || current() <= 1;
        // no damage may be applied here while the hit is on its way to somebody else. The content alone: a click on an
        // inert window would go through to the map
        const form = root.querySelector(".window-content") ?? root;
        form.inert = true;
        try {
          if (!to?.actor) throw new Error(game.i18n.localize("SWFFG.ApplyDamage.TargetGone"));
          await HitTalents.redirect(message, { talent: lead ? LEAD : TAKE, actorUuid: holder.actor.uuid, from: token.uuid, to: to.uuid, all: all && !partial });
        } catch (err) {
          ui.notifications.warn(err?.message ?? String(err));
          return t("Failed", { name: holder.name });
        } finally {
          form.inert = false;
        }
        if (all) this._callOff(questions, question);
        await moveHit(to, all);
        return t("Moved", { name: to.name });
      }
      const said = [];
      for (const key of answer.ticks ?? []) {
        const box = root.querySelector(`input[name="defenceTalent"][value="${key}"]`);
        if (!box) continue;
        box.checked = true;
        said.push(t("Ticks", { name: holder.name, talent: holder.offers.ticks.find((tick) => tick.key === key)?.talent ?? "" }));
      }
      const uses = holder.offers.block ? nat(answer.uses) : 0;
      if (uses && blockedBy && blockedBy !== holder) said.push(t("AlreadyBlocked", { name: blockedBy.name }));
      else if (uses) {
        fill(holder, uses, answer.unarmed);
        this._callOff(blocked(uses), question);
        said.push(t("Uses", { name: holder.name, talent: holder.offers.block.talent, count: uses }));
      }
      if (answer.moved) said.push(t("Moves", { name: holder.name }));
      if (answer.deck) {
        said.push(t(`Deck.${answer.deck}`, { name: holder.name }));
        if (answer.deck === "out") await HitTalents.recordDeck(message, [token.uuid, ...(answer.allies ?? [])]).catch((err) => CONFIG.logger?.warn?.("Hit prompt: could not record Hit The Deck", err));
      }
      return said.join(" ");
    };

    for (const holder of holders) {
      const { offers } = holder;
      const user = DefensePrompt.responder(holder.actor);
      if (!this._isMine(user)) {
        this._question(line, questions, user, holder, payload(holder, offers), (answer, question) => carryOut(holder, answer, question));
        continue;
      }
      // the tick boxes are in this user's window already
      if (offers.block) {
        const { talent, value, bareHanded } = offers.block;
        const row = this._row(line, t("Has", { name: holder.name, talent, value, cost: cost(bareHanded, holder.offers.block?.less) }));
        this._button(row, t("UseTalent", { talent }), () => {
          fill(holder, current(), bareHanded);
          this._callOff(blocked(current()));
        });
      }
      const others = [
        offers.take ? { talent: TAKE, only: { take: true }, text: t("HasTake", { name: holder.name, ally: token.name }) } : null,
        offers.lead?.length ? { talent: LEAD, only: { lead: offers.lead }, text: t("HasLead", { name: holder.name }) } : null,
        offers.unyielding ? { talent: UNYIELDING, only: { unyielding: true }, text: t("HasUnyielding", { name: holder.name, count: UNYIELDING_STRAIN, track: trackLabel(holder.actor) }) } : null,
        offers.deck ? { talent: DECK, only: { deck: offers.deck }, text: t("HasDeck", { name: holder.name }) } : null,
      ].filter(Boolean);
      for (const { talent, only, text } of others) {
        const row = this._row(line, text);
        const button = this._button(row, t("UseTalent", { talent }), async () => {
          const answer = await this._answer({ ...payload(holder, only), id: foundry.utils.randomID(), manual: true });
          const done = answer ? await carryOut(holder, answer) : "";
          if (!done) return;
          row.querySelector("span").textContent = done;
          button.remove();
        });
      }
    }
    return () => this._callOff(questions);
  }

  /** Everybody who has something against the hit, with what they have. */
  static _holders({ token, actor, guard, itemData, attackerActor, ticks }) {
    const holders = new Map();
    const holder = (who, name) => {
      if (!holders.has(who.uuid)) holders.set(who.uuid, { actor: who, name, guard: false, offers: {} });
      return holders.get(who.uuid);
    };
    const target = holder(actor, token.name);
    target.offers = {
      block: this.talentOf(actor, itemData, attackerActor),
      lead: HitTalents.subordinates(actor, attackerActor?.uuid),
      unyielding: HitTalents.mayUnyield(actor, itemData),
      deck: HitTalents.mayHitTheDeck(actor, itemData) ? HitTalents.deckOffer(token, actor) : null,
    };
    const block = guard ? this.talentOf(guard, itemData, attackerActor) : null;
    if (block) {
      const entry = holder(guard, guard.name);
      entry.guard = true;
      entry.offers.block = block;
    }
    const taker = HitTalents.interposer(actor);
    if (taker && taker.actor.uuid !== attackerActor?.uuid) {
      const entry = holder(taker.actor, taker.token.name);
      entry.token = taker.token;
      entry.offers.take = true;
    }
    for (const tick of ticks ?? []) {
      const payer = fromUuidSync(tick.payer, { strict: false });
      if (!payer || (tick.destiny !== false && !HitTalents.hasDestiny(payer))) continue;
      (holder(payer, payer.uuid === actor.uuid ? token.name : payer.name).offers.ticks ??= []).push(tick);
    }
    return [...holders.values()].filter((entry) => namesOf(entry.offers).length);
  }

  /**
   * Ask everybody an explosion reaches who has Hit The Deck, over Apply Blast's table.
   * @param {HTMLElement} root  the Apply Blast window
   * @param {object} blast
   * @param {{token: TokenDocument, actor: Actor}[]} blast.rows
   * @param {object} blast.itemData
   * @param {string} blast.attacker
   * @param {string} blast.weapon
   * @param {function(string[]): void} blast.spare  untick these token uuids
   * @returns {?function(): void} calls the questions off
   */
  static attachBlast(root, { rows, itemData, attacker, weapon, spare }) {
    if (!this.enabled) return null;
    const holders = rows.filter((row) => !row.out && HitTalents.mayHitTheDeck(row.actor, itemData));
    if (!holders.length) return null;
    const line = this._place(root, root?.querySelector(".ffg-blast-table"));
    if (!line) return null;
    const questions = [];
    for (const { token, actor } of holders) {
      const holder = { actor, name: token.name };
      // only those the blast reaches have to get out of it
      const { count, allies: near } = HitTalents.deckOffer(token, actor);
      const allies = near.filter((ally) => rows.some((row) => row.token.uuid === ally.uuid));
      const data = { actorUuid: actor.uuid, name: token.name, blast: true, attacker, weapon, hits: 1, offers: { deck: { allies, count } } };
      const carryOut = (answer) => {
        if (!answer.deck) return "";
        if (answer.deck === "out") spare([token.uuid, ...(answer.allies ?? [])]);
        return t(answer.deck === "out" ? "BlastOut" : "Deck.cover", { name: token.name });
      };
      const user = DefensePrompt.responder(actor);
      if (!this._isMine(user)) {
        this._question(line, questions, user, holder, data, carryOut);
        continue;
      }
      const row = this._row(line, t("HasDeck", { name: token.name }));
      const button = this._button(row, t("UseTalent", { talent: DECK }), async () => {
        const answer = await this._answer({ ...data, id: foundry.utils.randomID(), manual: true });
        const done = answer ? carryOut(answer) : "";
        if (!done) return;
        row.querySelector("span").textContent = done;
        button.remove();
      });
    }
    return () => this._callOff(questions);
  }

  /* -------------------------------------------- */
  /*  The defender's side                         */
  /* -------------------------------------------- */

  static _withdraw(id) {
    this._cancelled.add(id);
    this._open.get(id)?.close();
  }

  /**
   * Ask this user what its character does about a hit; a move is made and paid for here.
   * @returns {Promise<?{uses: number, unarmed: boolean, ticks: string[], take: boolean, lead: ?string, moved: boolean,
   *   deck: ?("out"|"cover"), allies: string[]}>} null for no answer
   */
  static async _answer(question) {
    const { id, actorUuid, manual = false } = question;
    const actor = await fromUuid(actorUuid ?? "").catch(() => null);
    if (!actor?.isOwner || this._cancelled.has(id)) return null;
    const encounter = TalentUses.period("encounter");
    const muteKey = question.blast ? `${actorUuid}:blast` : actorUuid;
    if (!manual && this._muted.get(muteKey) === encounter) return { uses: 0 };

    const choice = await this._ask(question, actor);
    if (!choice || typeof choice !== "object") return null;
    if (choice.mute) this._muted.set(muteKey, encounter);
    const { mute: _mute, unyielding, ...answer } = choice;
    // called off in the meantime: a move is not paid for
    if (this._cancelled.has(id)) return null;
    // someone else takes the attack, so nothing else is used against it
    if (answer.lead || answer.take) return { lead: answer.lead, take: answer.take };
    if (unyielding) answer.moved = await HitTalents.unyielding(actor, question.name);
    if (answer.deck) {
      const allies = (question.offers.deck.allies ?? []).filter((ally) => answer.allies?.includes(ally.uuid));
      if (!(await HitTalents.hitTheDeck(actor, answer.deck, { name: question.name, allies: allies.map((ally) => ally.name) }))) answer.deck = null;
    }
    return answer;
  }

  static async _ask(question, actor) {
    const { id, hits, offers, manual = false } = question;
    const { block } = offers;
    const names = namesOf(offers);
    // a window with one talent has no box to tick: its button uses it
    const single = names.length === 1;
    const track = strainTrack(actor, true);
    const trackName = trackLabel(actor);
    const stat = actor.system?.stats?.[track];
    const price = (uses) => (block.uses === null ? uses : Math.min(uses, block.uses)) * (STRAIN - (block.less ?? 0));

    const lines = [
      question.blast
        ? t("InBlast", { name: question.name, attacker: question.attacker, weapon: question.weapon })
        : t(question.ally ? (block ? "HitAlly" : "HitOther") : "Hit", { attacker: question.attacker, weapon: question.weapon, name: question.name, ally: question.ally ?? "", damage: question.incoming }),
      hits > 1 ? t("Hits", { count: hits }) : null,
      question.blast ? null : block ? t("Preview", { talent: block.talent, plain: question.plain, blocked: block.blocked }) : t(question.vehicle ? "PreviewVehicle" : "PreviewPlain", { plain: question.plain }),
    ].filter(Boolean);

    const parts = [];
    const tick = (name, label) => parts.push(single ? `<p>${escapeHTML(label)}</p>` : `<label class="checkbox"><input type="checkbox" name="${name}" /> ${escapeHTML(label)}</label>`);
    const select = (name, label, options, none) =>
      parts.push(
        `<div class="form-group"><label>${escapeHTML(label)}</label><select name="${name}">${(single ? options : [{ value: "", label: none }, ...options])
          .map((option) => `<option value="${escapeHTML(String(option.value))}" ${option.selected ? "selected" : ""}>${escapeHTML(option.label)}</option>`)
          .join("")}</select></div>`
      );
    if (block) {
      if (single && hits <= 1) parts.push(`<p>${escapeHTML(t("Cost", { cost: price(1), track: trackName }))}</p>`);
      else {
        const options = Array.from({ length: hits }, (_, index) => index + 1).map((count) => ({ value: count, label: t("UsesOption", { count, cost: price(count), track: trackName }), selected: count === hits }));
        select("uses", single ? t("HitsBlocked") : t("BlockOn", { talent: block.talent }), options, t("DoNotUse"));
      }
      if (block.unarmed) parts.push(`<label class="checkbox"><input type="checkbox" name="unarmed" ${block.bareHanded ? "checked" : ""} /> ${escapeHTML(t("Unarmed"))}</label>`);
    }
    for (const entry of offers.ticks ?? []) tick(`tick-${entry.key}`, entry.label);
    if (offers.take) tick("take", t(hits > 1 ? "TakeOne" : "Take", { ally: question.ally ?? "" }));
    if (offers.lead?.length) select("lead", t("Lead"), offers.lead.map((entry) => ({ value: entry.uuid, label: entry.far ? t("LeadFar", { name: entry.name }) : entry.name })), t("DoNotUse"));
    if (offers.unyielding) tick("unyielding", t("Unyielding", { count: UNYIELDING_STRAIN, track: trackName }));
    if (offers.deck) {
      select("deck", t("DeckLabel"), ["out", "cover"].map((value) => ({ value, label: game.i18n.localize(`SWFFG.HitTalents.Deck.${value}`) })), t("DoNotUse"));
      const { allies = [], count = 0 } = offers.deck;
      if (count && allies.length) {
        parts.push(`<p class="notes">${escapeHTML(game.i18n.format("SWFFG.HitTalents.AlliesHint", { count }))}</p>`);
        for (const ally of allies) parts.push(`<label class="checkbox"><input type="checkbox" name="ally" value="${escapeHTML(ally.uuid)}" /> ${escapeHTML(ally.name)}</label>`);
      }
    }
    if (!manual) parts.push(`<label class="checkbox notes"><input type="checkbox" name="mute" /> ${escapeHTML(game.i18n.localize("SWFFG.DodgePrompt.Mute"))}</label>`);

    const read = (button, use) => {
      const { form } = button;
      const field = (name) => form.querySelector(`[name="${name}"]`);
      const on = (name, offered) => use && Boolean(offered) && (single || Boolean(field(name)?.checked));
      const value = (name) => (use ? field(name)?.value || null : null);
      return {
        uses: use && block ? nat(field("uses") ? field("uses").value : 1) : 0,
        unarmed: Boolean(field("unarmed")?.checked),
        ticks: (offers.ticks ?? []).filter((entry) => on(`tick-${entry.key}`, true)).map((entry) => entry.key),
        take: on("take", offers.take),
        lead: value("lead"),
        unyielding: on("unyielding", offers.unyielding),
        deck: value("deck"),
        allies: use ? [...form.querySelectorAll('input[name="ally"]:checked')].map((input) => input.value).slice(0, offers.deck?.count ?? 0) : [],
        mute: Boolean(field("mute")?.checked),
      };
    };
    if (!manual) foundry.audio.AudioHelper.play({ src: CONFIG.sounds.notification, volume: 0.6 }, false);
    const timer = setTimeout(() => this._open.get(id)?.close(), WAIT_MS);
    try {
      return await DialogV2.wait({
        window: { title: single && block ? t("Title", { talent: block.talent }) : single ? names[0] : t("TitleHit"), icon: "fa-solid fa-shield-halved" },
        classes: ["dialog", "starwarsffg", "ffg-dodge-prompt"],
        position: { width: 420 },
        content: `${lines.map((text) => `<p>${escapeHTML(text)}</p>`).join("")}<fieldset><legend>${escapeHTML(question.name)}${stat ? ` (${escapeHTML(trackName)} ${nat(stat.value)} / ${nat(stat.max)})` : ""}</legend>${parts.join("")}</fieldset>`,
        buttons: [
          { action: "use", icon: "fa-solid fa-shield-halved", label: single ? names[0] : game.i18n.localize("SWFFG.DodgePrompt.Use"), default: true, callback: (_event, button) => read(button, true) },
          { action: "skip", icon: "fa-solid fa-xmark", label: t(manual ? "Cancel" : "Skip"), callback: (_event, button) => read(button, false) },
        ],
        render: (_event, dialog) => {
          this._open.set(id, dialog);
          // called off while the window was being drawn
          if (this._cancelled.has(id)) dialog.close();
        },
        rejectClose: false,
      });
    } finally {
      clearTimeout(timer);
      this._open.delete(id);
    }
  }

  /** Call once, at ready. */
  static register() {
    if (CONFIG.queries) CONFIG.queries[QUERY] = (question) => this._answer(question ?? {});
    game.socket.on(SOCKET, (data) => {
      if (data?.event === CANCEL_EVENT && data.id) this._withdraw(data.id);
    });
  }
}
