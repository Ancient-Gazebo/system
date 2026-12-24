/**
 * Signature abilities: the cards on the actor sheets' Talents tab, using one, and the card that leaves in chat.
 *
 *   signature-text.js   what using an ability takes, read from its wording with the learned upgrades counted in
 *   signature-rules.js  what each ability does: the effect buttons on its chat card (Talent Automation)
 *   signature-dice.js   the abilities that change dice already rolled
 *
 * The sheet's cards look like the Force powers' (helpers/force-powers.js, whose reading of a tree and whose styles they
 * share); what is folded open is kept on the sheet instance. Use asks for the skill when there is a choice, opens the
 * check, and once it is rolled spends the Destiny Points and a use (`flags.starwarsffg.signatureUses.<item id>`
 * `{period, count}`, counted while Talent Use Tracking is on). The roll card, or a plain card for an ability without a
 * check, carries `flags.starwarsffg.signature` with the texts as they were, so it still reads right after the ability has
 * changed. What was applied from it is in `signatureApplied`, where End takes it off again.
 */
import DiceHelpers from "./dice-helpers.js";
import DestinySession from "./destiny-session.js";
import AttackModifiers from "./attack-modifiers.js";
import ForcePoints from "./force-points.js";
import ForcePowers from "./force-powers.js";
import { animate, nat, norm, takeBack } from "./force-effects.js";
import TalentAutomation from "./talent-automation.js";
import TalentCombat, { payDestiny, targetsOf } from "./talent-combat.js";
import TalentUses from "./talent-uses.js";
import SignatureRules from "./signature-rules.js";
import PopoutEditor from "../popout-editor.js";
import { hardest, skillKeys } from "./force-checks.js";
import { powerLines } from "./force-power-text.js";
import { plainText, readSignature, signatureKind, skillsIn } from "./signature-text.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";

const DIFFICULTIES = ["Simple", "Easy", "Average", "Hard", "Daunting", "Formidable"];
const FLAG = "signature";
const APPLIED = "signatureApplied";
const USES = "signatureUses";
const STRIP = "ffg-signature-strip";
const PILOT = "sig-";
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Signature.${key}`, data) : game.i18n.localize(`SWFFG.Signature.${key}`));
const render = (text) => PopoutEditor.replaceDiceSymbols(powerLines(text).map((line) => `<p>${line}</p>`).join(""));
const skillLabel = (actor, key) => game.i18n.localize(actor.system?.skills?.[key]?.label ?? key);

/** The actor's skills an ability names: "Knowledge (Science)" may be called Science here, "Knowledge" is any of them. */
function namedSkills(actor, names) {
  const skills = actor.system?.skills ?? {};
  const out = [];
  for (const name of names) {
    if (name === "Knowledge") {
      out.push(...Object.keys(skills).filter((key) => skills[key].type === "Knowledge" || norm(key).startsWith("knowledge")));
      continue;
    }
    const found = skillKeys(actor, [name]);
    const inner = /\(([^)]+)\)/.exec(name)?.[1];
    out.push(...(found.length || !inner ? found : skillKeys(actor, [inner])));
  }
  return [...new Set(out)];
}

export default class SignatureAbilities {
  static _state(sheet) {
    return (sheet._signatureState ??= { cards: {}, chips: {} });
  }

  /** What using it takes, as short facts. */
  static facts(spec) {
    const out = [{ icon: "clock", text: t(`Time.${spec.time}`) }];
    out.push({ icon: "circle-half-stroke", text: t(spec.destiny === 1 ? "DestinyOne" : "Destiny", { count: spec.destiny }) });
    if (spec.check) {
      const skills = spec.check.skills.join(" / ");
      out.push({ icon: "dice-d20", text: spec.check.opposed ? t("Opposed", { skills, against: spec.check.opposed }) : t("Check", { difficulty: t(`Difficulty.${DIFFICULTIES[spec.check.difficulty]}`), skills }) });
      if (spec.boost) out.push({ icon: "plus", text: t("Boost", { count: spec.boost }) });
      if (spec.removeSetback) out.push({ icon: "minus", text: t("RemoveSetback", { count: spec.removeSetback }) });
    }
    out.push({ icon: "rotate", text: t(spec.uses === 1 ? "UsesOne" : "Uses", { count: spec.uses }) });
    return out;
  }

  /** @returns {object[]} what templates/parts/actor/ffg-signatureability.html draws */
  static sheetData(sheet) {
    const items = sheet.actor.items.filter((item) => item.type === "signatureability").sort((a, b) => a.name.localeCompare(b.name));
    const state = this._state(sheet);
    return items.map((item) => {
      const [basic, ...upgrades] = ForcePowers.entries(item);
      const spec = readSignature([basic, ...upgrades]);
      const plain = JSON.stringify(this.facts(readSignature([basic])));
      const chosen = state.chips[item.id] ?? null;
      const chips = upgrades.map((entry) => ({
        key: entry.key,
        name: entry.name,
        rank: entry.rank > 1 ? entry.rank : null,
        // an upgrade that changes what using the ability takes, or one that changes what it does
        group: JSON.stringify(this.facts(readSignature([basic, entry]))) === plain ? "effect" : "activation",
        html: PopoutEditor.replaceDiceSymbols(entry.text),
        open: entry.key === chosen,
      }));
      return {
        id: item.id,
        name: item.name,
        open: state.cards[item.id] ?? items.length <= 2,
        html: PopoutEditor.replaceDiceSymbols(basic.text),
        facts: this.facts(spec),
        uses: this.usesText(sheet.actor, item, spec),
        used: this.usesLeft(sheet.actor, item, spec) === 0,
        usable: sheet.actor.isOwner,
        count: game.i18n.format(`SWFFG.PowerCards.${upgrades.length === 1 ? "UpgradeOne" : "UpgradeCount"}`, { count: upgrades.length }),
        groups: ["activation", "effect"].map((group) => ({ label: t(`Group.${group}`), chips: chips.filter((chip) => chip.group === group) })).filter((entry) => entry.chips.length),
      };
    });
  }

  static activateSheet(sheet, root) {
    const state = this._state(sheet);
    for (const card of root?.querySelectorAll?.(".ffg-signatures .ffg-force-power") ?? []) {
      const id = card.dataset.itemId;
      const head = card.querySelector(".ffg-force-head");
      const toggle = (event) => {
        // the edit, refund and delete controls have handlers of their own
        if (event.target.closest(".item-control")) return;
        event.preventDefault();
        state.cards[id] = card.classList.toggle("open");
        head.setAttribute("aria-expanded", String(state.cards[id]));
      };
      head.addEventListener("click", toggle);
      head.addEventListener("keydown", (event) => {
        if (["Enter", " "].includes(event.key)) toggle(event);
      });
      for (const chip of card.querySelectorAll(".ffg-force-upgrade")) {
        chip.addEventListener("click", (event) => {
          event.preventDefault();
          const open = !chip.classList.contains("open");
          state.chips[id] = open ? chip.dataset.upgradeKey : null;
          for (const other of card.querySelectorAll(".ffg-force-upgrade")) {
            other.classList.toggle("open", open && other === chip);
            other.setAttribute("aria-expanded", String(open && other === chip));
          }
          for (const text of card.querySelectorAll(".ffg-force-text")) text.classList.toggle("open", text.dataset.upgradeKey === state.chips[id]);
        });
      }
      card.querySelector(".ffg-signature-use")?.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.use(sheet.actor, sheet.actor.items.get(id));
      });
      for (const send of card.querySelectorAll(".ffg-force-send")) {
        send.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          ForcePowers.sendToChat(sheet.actor, sheet.actor.items.get(id), send.closest("[data-upgrade-key]").dataset.upgradeKey);
        });
      }
    }
  }

  /** The head's context menu on the sheet: a GM gives a use back. */
  static contextItems(actor) {
    const itemOf = (el) => actor.items.get(el.dataset.itemId);
    return [
      {
        label: t("GiveBack"),
        icon: '<i class="fa-solid fa-rotate-left"></i>',
        visible: (el) => game.user.isGM && this.usesSpent(actor, itemOf(el)) > 0,
        onClick: (_event, el) => this._countUse(actor, itemOf(el), -1),
      },
    ];
  }

  /* -------------------------------------------- */
  /*  Uses                                        */
  /* -------------------------------------------- */

  static read(item) {
    return readSignature(ForcePowers.entries(item));
  }

  static usesSpent(actor, item) {
    if (!TalentUses.enabled || !item) return 0;
    const record = actor?.flags?.starwarsffg?.[USES]?.[item.id];
    return record?.period === TalentUses.period("session") ? nat(record.count) : 0;
  }

  static usesLeft(actor, item, spec = this.read(item)) {
    return Math.max(0, spec.uses - this.usesSpent(actor, item));
  }

  static usesText(actor, item, spec) {
    return TalentUses.enabled ? t("UsesLeft", { left: this.usesLeft(actor, item, spec), count: spec.uses }) : "";
  }

  static async _countUse(actor, item, change = 1) {
    if (!TalentUses.enabled || !item || !actor.isOwner) return;
    await actor.update({ [`flags.starwarsffg.${USES}.${item.id}`]: { period: TalentUses.period("session"), count: Math.max(0, this.usesSpent(actor, item) + change) } });
  }

  /* -------------------------------------------- */
  /*  Using one                                   */
  /* -------------------------------------------- */

  static _busy = new Set();

  /**
   * Use an ability: its dialog, then the check or the card.
   * @param {{spendAction?: Function, spendManeuver?: Function}} [pilot]  the Character Pilot's turn bookkeeping
   */
  static async use(actor, item, pilot = {}) {
    if (!actor?.isOwner || !item || !actor.verifyEditModeIsNotEnabled() || this._busy.has(actor.uuid)) return;
    this._busy.add(actor.uuid);
    try {
      await this._use(actor, item, pilot);
    } catch (err) {
      console.error("Star Wars FFG | Using a signature ability failed", err);
      ui.notifications.error(err?.message || t("Errors.Failed"));
    } finally {
      this._busy.delete(actor.uuid);
    }
  }

  static async _use(actor, item, pilot) {
    const entries = ForcePowers.entries(item);
    const [basic, ...upgrades] = entries;
    const spec = readSignature(entries);
    const gm = game.user.isGM;
    const left = this.usesLeft(actor, item, spec);
    const short = spec.destiny ? DestinySession.emptyReason(DestinySession.side(actor), spec.destiny) : null;
    if (!gm && !left) return ui.notifications.warn(t("Errors.Used", { name: item.name }));
    if (!gm && short) return ui.notifications.warn(short);

    const targets = targetsOf(actor);
    // Prophecy of Doom: a foe's prophecy is an opposed check instead
    const versus = spec.check && !spec.check.opposed ? upgrades.map((entry) => /\bmaking an opposed (.+?) vs\.? (.+?) check\b/i.exec(plainText(entry.text))).find(Boolean) : null;
    const answer = await this._ask(actor, item, spec, { left, short, targets, versus });
    if (!answer) return;

    const payment = answer.pay ? spec.destiny : 0;
    const flag = {
      itemId: item.id,
      actorUuid: actor.uuid,
      name: item.name,
      img: item.img,
      kind: signatureKind(item.name),
      text: basic.text,
      upgrades: upgrades.map(({ key, name, rank, text }) => ({ key, name, rank, text })),
      destiny: payment,
      targets: targets.map((token) => token.document.uuid),
    };
    const after = async () => {
      let paid = null;
      for (let i = 0; i < payment; i++) paid = await payDestiny(actor);
      await this._countUse(actor, item);
      if (spec.time === "action") await pilot.spendAction?.();
      return paid ? DestinySession.spentText(paid.side, paid.pool, payment) : null;
    };
    if (spec.time === "maneuver" && pilot.spendManeuver && !(await pilot.spendManeuver())) return;
    if (!spec.check) {
      flag.spent = await after();
      await this._post(actor, flag);
      return;
    }

    let { difficulty } = spec.check;
    let upgraded = 0;
    if (answer.opposed) {
      if (targets.length) ({ difficulty, upgrades: upgraded } = hardest(targets, answer.opposed));
      else ({ difficulty, upgraded } = answer);
    }
    // "upgraded once if the Mark is a Rival, or twice if they are a Nemesis"
    if (/upgraded once if .{0,30}\brival\b.{0,30}\btwice if .{0,30}\bnemesis\b/i.test(plainText(basic.text)) && targets.length) {
      upgraded += Math.max(...targets.map((token) => ({ rival: 1, nemesis: 2 })[token.actor.type] ?? 0));
    }
    await this.roll(actor, { skill: answer.skill, difficulty, upgrades: upgraded, boost: spec.boost, removeSetback: spec.removeSetback, title: item.name, flag, after });
  }

  /** The Use dialog. @returns {Promise<?{skill: ?string, opposed: ?string, difficulty: number, upgraded: number, pay: boolean}>} */
  static async _ask(actor, item, spec, { left, short, targets, versus }) {
    const gm = game.user.isGM;
    const rows = [];
    const field = (label, input) => rows.push(`<div class="form-group"><label>${escapeHTML(label)}</label>${input}</div>`);
    const options = (keys) => keys.map((key) => `<option value="${escapeHTML(key)}">${escapeHTML(skillLabel(actor, key))}</option>`).join("");
    if (spec.check) {
      let keys = namedSkills(actor, spec.check.skills);
      // a skill list without the skill named: the table picks what stands in for it
      if (!keys.length) keys = Object.keys(actor.system?.skills ?? {});
      if (keys.length > 1) field(game.i18n.localize("SWFFG.TalentActions.Ask.Skill"), `<select name="skill">${options(keys)}</select>`);
      else rows.push(`<input type="hidden" name="skill" value="${escapeHTML(keys[0] ?? "")}" />`);
      if (versus) field(t("Ask.Check"), `<select name="versus"><option value="">${escapeHTML(t(`Difficulty.${DIFFICULTIES[spec.check.difficulty]}`))}</option><option value="yes">${escapeHTML(t("Ask.Against", { skill: versus[2] }))}</option></select>`);
      if ((spec.check.opposed || versus) && !targets.length) {
        rows.push(`<p class="notes">${escapeHTML(t("Ask.NoOpponent"))}</p>`);
        field(t("Ask.Difficulty"), '<input type="number" name="difficulty" min="0" max="8" value="3" />');
        field(t("Ask.Upgrades"), '<input type="number" name="upgraded" min="0" max="8" value="0" />');
      }
    }
    const facts = this.facts(spec).map((fact) => `<span style="white-space:nowrap;"><i class="fa-solid fa-${fact.icon}"></i> ${escapeHTML(fact.text)}</span>`).join(" ");
    const notes = [];
    if (TalentUses.enabled) notes.push(left ? this.usesText(actor, item, spec) : t("Ask.Again", { name: item.name }));
    if (short) notes.push(short);
    // only the GM may let it go unpaid
    if (gm && spec.destiny) field(t(spec.destiny === 1 ? "Ask.PayOne" : "Ask.Pay", { count: spec.destiny }), `<input type="checkbox" name="pay" ${short ? "disabled" : "checked"} />`);
    const answer = await DialogV2.wait({
      window: { title: item.name },
      classes: ["dialog", "starwarsffg"],
      position: { width: 420 },
      content: `<p style="display:flex;flex-wrap:wrap;gap:4px 14px;margin:0 0 6px;">${facts}</p>${notes.map((note) => `<p class="notes">${escapeHTML(note)}</p>`).join("")}${rows.join("")}`,
      buttons: [
        {
          action: "use",
          icon: "fa-solid fa-star",
          label: t(spec.check ? "Ask.Roll" : "Use"),
          default: true,
          callback: (_event, button) => {
            const value = (name) => button.form.elements[name]?.value;
            return { skill: value("skill") || null, opposed: spec.check?.opposed ?? (value("versus") ? skillsIn(versus[2])[0] ?? null : null), difficulty: nat(value("difficulty")), upgraded: nat(value("upgraded")), pay: gm ? Boolean(button.form.elements.pay?.checked) : true };
          },
        },
        { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel") },
      ],
      rejectClose: false,
    });
    return answer && typeof answer === "object" ? answer : null;
  }

  /** Roll an ability's check through the roll dialog. */
  static async roll(actor, { skill, difficulty, upgrades = 0, boost = 0, removeSetback = 0, title, flag, after = null }) {
    const extras = TalentCombat.situation(actor, null, skill);
    const assemble = async (overrides) => {
      const assembled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, overrides, baseDifficulty: difficulty, extraBoost: boost, talentExtras: extras });
      if (upgrades) assembled.dicePool.upgradeDifficulty(upgrades);
      if (removeSetback) assembled.dicePool.remsetback = nat(assembled.dicePool.remsetback) + removeSetback;
      return assembled;
    };
    const rolled = await assemble(null);
    const label = game.i18n.localize(rolled.label);
    return DiceHelpers.displayRollDialog(await actor.sheet.getData(), rolled.dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${label}`, rolled.label, { name: label, type: "skill" }, title, undefined, {
      profile: DiceHelpers.buildProfileOptions(actor.system, null, rolled, assemble),
      rangeNotice: AttackModifiers.mergeNotices(TalentCombat.notice(extras)),
      talentCombat: extras,
      messageFlags: { [FLAG]: flag },
      onRolled: async (message) => {
        const spent = await after?.(message);
        if (spent && message?.isOwner) await message.update({ [`flags.starwarsffg.${FLAG}.spent`]: spent });
      },
    });
  }

  /** The card of an ability used without a check. */
  static _post(actor, flag) {
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card"><div class="ffg-spend-card-title"><i class="fa-solid fa-star"></i> <strong>${escapeHTML(t("Card.Used", { name: actor.name, ability: flag.name }))}</strong></div></div>`,
      flags: { starwarsffg: { [FLAG]: flag } },
    });
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    return (actor?.items ?? [])
      .filter((item) => item.type === "signatureability")
      .map((item) => {
        const spec = this.read(item);
        return { key: `${PILOT}${item.id}`, talent: item.name, label: item.name, icon: "fa-solid fa-medal", tooltip: this.facts(spec).map((fact) => fact.text).join(", "), used: !this.usesLeft(actor, item, spec), action: spec.time === "action", maneuver: spec.time === "maneuver" };
      });
  }

  static handles(key) {
    return String(key).startsWith(PILOT);
  }

  static run(actor, key, pilot) {
    return this.use(actor, actor.items.get(String(key).slice(PILOT.length)), pilot);
  }

  /* -------------------------------------------- */
  /*  The chat card                               */
  /* -------------------------------------------- */

  /** Which texts are open on which card, on this client. */
  static _open = new Map();
  static _running = new Set();

  static canUse(message) {
    if (!message || message.flags?.starwarsffg?.destinyRerolledAs) return false;
    if (game.user.isGM) return true;
    return message.isOwner && Boolean(this.actorOf(message)?.isOwner);
  }

  static actorOf(message) {
    return ForcePoints.rollerActor(message) ?? fromUuidSync(message?.flags?.starwarsffg?.[FLAG]?.actorUuid ?? "", { strict: false }) ?? null;
  }

  /** What a card says, ready for the rules to read. */
  static context(message, actor = this.actorOf(message)) {
    const flag = message.flags.starwarsffg[FLAG];
    const entries = [{ key: "basic", name: flag.name, rank: 1, text: flag.text }, ...(flag.upgrades ?? [])];
    const ffg = ForcePoints.roll(message)?.ffg ?? null;
    const net = ffg ? nat(ffg.success) - nat(ffg.failure) : 0;
    const texts = entries.slice(1).map((entry) => ({ ...entry, plain: plainText(entry.text) }));
    return {
      message,
      actor,
      flag,
      entries,
      spec: readSignature(entries),
      power: actor?.items?.get(flag.itemId) ?? { id: flag.itemId, name: flag.name, img: flag.img },
      kind: flag.kind,
      list: [],
      applied: Array.isArray(message.flags.starwarsffg[APPLIED]) ? message.flags.starwarsffg[APPLIED] : [],
      ffg: ffg ?? {},
      net: Math.max(0, net),
      failed: !!ffg && net <= 0,
      adv: ffg ? nat(ffg.advantage) - nat(ffg.threat) : 0,
      triumph: nat(ffg?.triumph),
      /** How often an upgrade of this name was bought. */
      rank: (name) => texts.reduce((sum, entry) => sum + (norm(entry.name) === norm(name) ? Math.max(1, nat(entry.rank)) : 0), 0),
      has: (...names) => texts.some((entry) => names.some((name) => norm(entry.name) === norm(name))),
      /** Whether an upgrade says something, for those whose names several share. */
      says: (pattern) => texts.some((entry) => pattern.test(entry.plain)),
    };
  }

  static bindChatMessage(message, html) {
    const flag = message?.flags?.starwarsffg?.[FLAG];
    if (!flag || message.isContentVisible === false) return;
    const content = html.find(".message-content")[0];
    if (!content || content.querySelector(`.${STRIP}`)) return;
    const strip = document.createElement("div");
    strip.className = `ffg-spend-strip ${STRIP}`;
    strip.innerHTML = this.stripHTML(message, flag);
    content.append(strip);
  }

  static stripHTML(message, flag) {
    const open = this._open.get(message.id) ?? new Set(["basic"]);
    const entries = [{ key: "basic", name: t("Card.Base"), rank: 1, text: flag.text }, ...(flag.upgrades ?? [])];
    const chips = entries.map((entry) => `<button type="button" class="ffg-force-chip${open.has(entry.key) ? " used" : ""}" data-signature-text="${escapeHTML(entry.key)}" aria-expanded="${open.has(entry.key)}">${escapeHTML(entry.name)}${entry.rank > 1 ? ` ×${entry.rank}` : ""}</button>`);
    const texts = entries.map((entry) => `<div class="ffg-signature-text${open.has(entry.key) ? " open" : ""}" data-text-of="${escapeHTML(entry.key)}">${entry.key === "basic" ? "" : `<strong>${escapeHTML(entry.name)}</strong>`}${render(entry.text)}</div>`);
    const parts = [
      `<div class="ffg-force-activated-head"><strong>${escapeHTML(flag.name)}</strong>${flag.destiny ? `<span class="ffg-force-paid">${escapeHTML(t(flag.destiny === 1 ? "DestinyOne" : "Destiny", { count: flag.destiny }))}</span>` : ""}</div>`,
      `<div class="ffg-force-chips">${chips.join("")}</div>`,
      ...texts,
    ];
    if (flag.spent) parts.push(`<div class="ffg-force-note">${escapeHTML(flag.spent)}</div>`);

    const canUse = this.canUse(message);
    const applied = Array.isArray(message.flags.starwarsffg[APPLIED]) ? message.flags.starwarsffg[APPLIED] : [];
    if (canUse && TalentAutomation.enabled) {
      const ctx = this.context(message);
      for (const note of SignatureRules.notes(ctx)) parts.push(`<div class="ffg-force-note"><i class="fa-solid fa-circle-info"></i> ${escapeHTML(note)}</div>`);
      const done = new Set(applied.map((entry) => entry.key));
      const buttons = (ctx.actor ? SignatureRules.actions(ctx) : [])
        .filter((action) => action.again || !done.has(action.key))
        .filter((action) => !ctx.failed || action.anyway || game.user.isGM)
        .map((action) => `<button type="button" class="ffg-force-effect" data-signature-effect="${escapeHTML(action.key)}" ${action.hint ? `data-tooltip="${escapeHTML(action.hint)}"` : ""}><i class="fa-solid fa-${action.icon ?? "bolt"}"></i> ${escapeHTML(action.label)}</button>`);
      if (buttons.length) {
        parts.push(`<div class="ffg-force-effects"><span class="ffg-spend-label">${escapeHTML(t("Card.Effects"))}</span>${ctx.failed ? `<span class="ffg-force-failed">${escapeHTML(t("Card.Failed"))}</span>` : ""}<div class="ffg-force-buttons">${buttons.join("")}</div></div>`);
      }
    }
    for (const entry of applied) {
      const end = canUse && entry.marks?.length ? `<a class="ffg-force-effect-end" role="button" tabindex="0" data-signature-end="${escapeHTML(entry.id)}"><i class="fa-solid fa-xmark"></i> ${escapeHTML(t("Card.End"))}</a>` : "";
      parts.push(`<div class="ffg-force-done"><i class="fa-solid fa-check"></i> <span>${escapeHTML(entry.line)}</span> ${end}</div>`);
    }
    return `<div class="ffg-force-powers">${parts.join("")}</div>`;
  }

  /** The strip's clicks, handled once for the page (a roll card's own listeners are unreliable). */
  static _onClick(event) {
    const strip = typeof event.target?.closest === "function" ? event.target.closest(`.${STRIP}`) : null;
    const message = strip ? game.messages?.get(strip.closest("[data-message-id]")?.dataset.messageId) : null;
    if (!message) return;
    event.preventDefault();
    event.stopPropagation();
    const chip = event.target.closest("[data-signature-text]");
    if (chip) {
      const key = chip.dataset.signatureText;
      const open = this._open.get(message.id) ?? new Set(["basic"]);
      if (!open.delete(key)) open.add(key);
      this._open.set(message.id, open);
      chip.classList.toggle("used", open.has(key));
      chip.setAttribute("aria-expanded", String(open.has(key)));
      for (const text of strip.querySelectorAll("[data-text-of]")) if (text.dataset.textOf === key) text.classList.toggle("open", open.has(key));
      return;
    }
    const effect = event.target.closest("[data-signature-effect]");
    const end = event.target.closest("[data-signature-end]");
    if ((!effect && !end) || this._running.has(message.id)) return;
    this._running.add(message.id);
    (effect ? this.apply(message, effect.dataset.signatureEffect) : this.end(message, end.dataset.signatureEnd))
      .catch((err) => {
        console.error("Star Wars FFG | Applying a signature ability's effect failed", err);
        ui.notifications.error(err?.message || t("Errors.Failed"));
      })
      .finally(() => this._running.delete(message.id));
  }

  static async apply(message, key) {
    const actor = this.actorOf(message);
    if (!actor || !this.canUse(message)) return;
    const ctx = this.context(message, actor);
    const action = SignatureRules.actions(ctx).find((candidate) => candidate.key === key);
    if (!action || (ctx.failed && !action.anyway && !game.user.isGM)) return;
    const done = await action.run(ctx);
    if (!done?.line) return;
    if (done.targets?.length) animate({ ...ctx, message: null }, done.targets);
    const entry = { id: foundry.utils.randomID(8), key, line: String(done.line).slice(0, 600), marks: done.marks ?? [] };
    await message.update({ [`flags.starwarsffg.${APPLIED}`]: [...(message.flags.starwarsffg[APPLIED] ?? []), entry] });
  }

  static async end(message, id) {
    if (!this.canUse(message)) return;
    const applied = message.flags.starwarsffg[APPLIED] ?? [];
    const entry = applied.find((candidate) => candidate.id === id);
    if (!entry) return;
    await takeBack(entry.marks);
    await message.update({ [`flags.starwarsffg.${APPLIED}`]: applied.filter((candidate) => candidate.id !== id) });
  }

  static register() {
    const listen = (doc) => doc?.addEventListener("click", (event) => this._onClick(event), { capture: true });
    listen(document);
    Hooks.on("openDetachedWindow", (_id, win) => listen(win?.document));
    // a new session gives the uses back: only the badge on open sheets changes
    Hooks.on("ffgTalentUsesChanged", () => {
      for (const app of foundry.applications.instances.values()) {
        const actor = app.document;
        if (!(actor instanceof Actor) || !app.rendered) continue;
        for (const badge of app.element?.querySelectorAll?.(".ffg-signature-uses") ?? []) {
          const item = actor.items.get(badge.closest("[data-item-id]")?.dataset.itemId);
          if (!item) continue;
          const spec = this.read(item);
          badge.textContent = this.usesText(actor, item, spec);
          badge.classList.toggle("spent", !this.usesLeft(actor, item, spec));
        }
      }
    });
    SignatureRules.register();
  }
}
