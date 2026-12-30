/**
 * Modifiers that count only sometimes: "a boost die to Stealth in the dark". An effect ticked Only Sometimes keeps its
 * dice out of the character's skills, and the roll dialog's Talents panel offers them as a tick box with the reason next
 * to it. Everything else the effect does (wounds, soak, a status) still applies all the time.
 *
 *   flags.starwarsffg.conditional      ticked
 *   flags.starwarsffg.conditionalWhen  the reason, in the table's own words
 *
 * The flags are on the Active Effect: a modifier row's own one is found by the row's key, as everywhere else. They are
 * set from the question mark on a row of a Modifiers tab, or from the effect's own window. Which changes are dice, and
 * that they are left out, is ActiveEffectFFG's (`isConditionalChange`).
 *
 * This is part of the modifiers, not of Talent Automation: a tick box is the only way such dice reach a roll, so it is
 * offered whatever the table tools say. Initiative has no Talents panel, and leaves them out.
 */
import { escapeHTML, loc } from "./html.js";
import { diceChange } from "../active-effects/active-effect-ffg.js";

const { DialogV2 } = foundry.applications.api;

/** What a dice field is shown as. */
const SYMBOL = {
  boost: "[BO]", setback: "[SE]", remsetback: "[SE]", difficulty: "[DI]", decreaseDifficulty: "[DI]", force: "[FO]", success: "[SU]", failure: "[FA]",
  advantage: "[AD]", threat: "[TH]", triumph: "[TR]", despair: "[DE]", light: "[LI]", dark: "[DA]",
};
/** Fields that take away what they are named after. */
const TAKES = new Set(["remsetback", "decreaseDifficulty"]);

const t = (key, data) => game.i18n.format(`SWFFG.Conditional.${key}`, data ?? {});

export default class ConditionalEffects {
  static register() {
    Hooks.on("renderActiveEffectConfig", (app, element) => this._decorateConfig(app, element));
    Hooks.on("renderApplicationV2", (app, element) => this._decorateRows(app, element));
  }

  static is(effect) {
    return Boolean(effect?.flags?.starwarsffg?.conditional);
  }

  /** Whether an effect has any dice to leave out. */
  static hasDice(effect) {
    return (effect?._source?.system?.changes ?? []).some((change) => diceChange(change.key));
  }

  /* -------------------------------------------- */
  /*  The roll dialog                             */
  /* -------------------------------------------- */

  /** What an effect gives a check of this skill and characteristic: `{field: amount}`. */
  static _dice(effect, skill, characteristic) {
    const out = {};
    for (const change of effect.changes) {
      const found = diceChange(change.key);
      if (!found) continue;
      const wanted = found.kind === "skills" ? skill : characteristic;
      if (!wanted || found.name.toLowerCase() !== wanted.toLowerCase()) continue;
      const amount = Math.trunc(Number(effect.scaleChangeValue?.(change) ?? change.value)) || 0;
      if (amount) out[found.field] = (out[found.field] ?? 0) + amount;
    }
    return out;
  }

  /** Put them on a pool, the way a skill's own dice get there (RollBuilderFFG#_syncSkillDice). */
  static _apply(pool, dice) {
    const count = (field) => dice[field] ?? 0;
    for (const field of ["boost", "setback", "remsetback"]) if (dice[field]) pool[field] = Math.max(0, (Number(pool[field]) || 0) + dice[field]);
    for (const field of ["success", "failure", "advantage", "threat", "triumph", "despair", "light", "dark"]) if (dice[field]) pool[field] = (Number(pool[field]) || 0) + dice[field];
    const difficulty = count("difficulty") - count("decreaseDifficulty");
    if (difficulty) pool.difficulty = Math.max(0, (Number(pool.difficulty) || 0) + difficulty);
    const upgrades = count("upgrades") - count("downgradeAbility");
    if (upgrades) pool.upgrade(upgrades);
    const upgradeDifficulty = count("upgradeDifficulty") - count("downgradeDifficulty");
    if (upgradeDifficulty) pool.upgradeDifficulty(upgradeDifficulty);
  }

  static _words(dice) {
    return Object.entries(dice)
      .map(([field, amount]) => {
        const size = Math.abs(amount);
        const takes = TAKES.has(field) !== amount < 0;
        if (!SYMBOL[field]) return t(`Dice.${field}`, { count: amount });
        return t(takes ? "Remove" : "Add", { dice: size > 5 ? `${size} ${SYMBOL[field]}` : SYMBOL[field].repeat(size) });
      })
      .join(", ");
  }

  /** Whose effect it is: the box of a tree, the item, or the effect's own name. */
  static _source(effect) {
    const item = effect.parent instanceof Item ? effect.parent : null;
    if (!item) return effect.name;
    if (!/^attr/.test(effect.name) && effect.name !== "(inherent)") return effect.name;
    for (const box of Object.values(item.system?.talents ?? item.system?.upgrades ?? {})) {
      if (box?.attributes && Object.hasOwn(box.attributes, effect.name)) return box.name || item.name;
    }
    return item.name;
  }

  /**
   * One tick box per effect that has dice for the check as the dialog now stands: a skill swap may bring others up.
   */
  static options({ app, actor, skill, add }) {
    const now = () => {
      const key = app?._profileSelection?.skill || skill;
      // a check that counts as another one has that one's dice (Martial Prowess, Shared Memories)
      return [app?._countsAs || key, app?._profileSelection?.characteristic || actor.system?.skills?.[key]?.characteristic];
    };
    for (const effect of actor.allApplicableEffects?.() ?? []) {
      if (!this.is(effect) || !effect.active || !this.hasDice(effect)) continue;
      const dice = () => this._dice(effect, ...now());
      const when = String(effect.flags.starwarsffg.conditionalWhen ?? "").trim();
      const pool = actor.system?.stats?.forcePool;
      add({
        key: `conditional-${effect.parent?.id ?? ""}-${effect.id}`,
        talent: this._source(effect),
        label: () => (when ? `${this._words(dice())} (${when})` : this._words(dice())),
        symbols: true,
        // it is not a talent being used: nothing to say in the chat
        quiet: true,
        visible: () => Object.keys(dice()).length > 0,
        // Force dice are the free ones, however many things let them join
        force: () => (dice().force ? Math.max(0, (Number(pool?.max) || 0) - (Number(pool?.value) || 0)) : 0),
        apply: (rolled) => this._apply(rolled, dice()),
      });
    }
  }

  /* -------------------------------------------- */
  /*  Setting it                                  */
  /* -------------------------------------------- */

  static _fields(effect) {
    const flags = effect.flags?.starwarsffg ?? {};
    return `
      <div class="form-group">
        <label>${loc("SWFFG.Conditional.Label")}</label>
        <div class="form-fields"><input type="checkbox" name="flags.starwarsffg.conditional" ${flags.conditional ? "checked" : ""} /></div>
        <p class="hint">${loc("SWFFG.Conditional.Hint")}</p>
      </div>
      <div class="form-group">
        <label>${loc("SWFFG.Conditional.When")}</label>
        <div class="form-fields"><input type="text" name="flags.starwarsffg.conditionalWhen" value="${escapeHTML(flags.conditionalWhen ?? "")}" placeholder="${loc("SWFFG.Conditional.WhenPlaceholder")}" /></div>
      </div>`;
  }

  /** The effect's own window. */
  static _decorateConfig(app, root) {
    const details = root?.querySelector?.('.tab[data-tab="details"]');
    if (!details || details.querySelector(".ffg-conditional") || !app.isEditable) return;
    const block = root.ownerDocument.createElement("div");
    block.className = "ffg-conditional";
    block.innerHTML = this._fields(app.document);
    details.append(block);
  }

  /** The document whose effects a window's modifier rows are: the sheet's own, or the item an editor works on. */
  static _host(app) {
    const host = app.data?.sourceObject ?? (app.object?.isUpgrade || app.object?.isTalent ? app.object.parent : null) ?? app.document ?? app.object;
    return host instanceof Item || host instanceof Actor ? host : null;
  }

  /** The question mark on each modifier row that adds dice. */
  static _decorateRows(app, root) {
    const rows = root?.querySelectorAll?.("li.attribute[data-attribute]");
    if (!rows?.length) return;
    const host = this._host(app);
    if (!host?.isOwner || app.isEditable === false) return;
    for (const row of rows) {
      if (row.querySelector(".ffg-conditional-toggle")) continue;
      const find = () => host.effects.find((entry) => (host instanceof Actor ? entry.flags?.starwarsffg?.actorModifier : entry.name) === row.dataset.attribute);
      const effect = find();
      if (!effect || !this.hasDice(effect)) continue;
      const button = row.ownerDocument.createElement("a");
      button.className = "ffg-conditional-toggle";
      button.innerHTML = '<i class="fa-solid fa-circle-question" inert></i>';
      const paint = (entry) => {
        button.classList.toggle("active", this.is(entry));
        const when = entry?.flags?.starwarsffg?.conditionalWhen;
        button.dataset.tooltip = this.is(entry) ? (when ? t("On", { when: escapeHTML(when) }) : t("OnPlain")) : t("Off");
      };
      paint(effect);
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const entry = find();
        if (entry && (await this.ask(entry, this._source(entry)))) paint(find());
      });
      const bin = row.querySelector('.attribute-control[data-action="delete"]');
      if (bin) bin.before(button);
      else row.append(button);
    }
  }

  /** Ask for the tick and the reason. @returns {Promise<boolean>} whether anything was saved */
  static async ask(effect, name) {
    const answer = await DialogV2.wait({
      window: { title: t("Title", { name }) },
      classes: ["starwarsffg", "ffg-conditional-dialog"],
      position: { width: 460 },
      content: this._fields(effect),
      rejectClose: false,
      buttons: [
        {
          action: "save", label: game.i18n.localize("SWFFG.Conditional.Save"), icon: "fa-solid fa-check", default: true,
          callback: (_event, button) => ({
            conditional: button.form.elements["flags.starwarsffg.conditional"].checked,
            conditionalWhen: button.form.elements["flags.starwarsffg.conditionalWhen"].value.trim(),
          }),
        },
        { action: "cancel", label: game.i18n.localize("Cancel"), icon: "fa-solid fa-xmark" },
      ],
    });
    if (!answer || typeof answer !== "object") return false;
    await effect.update({ "flags.starwarsffg": answer });
    return true;
  }
}
