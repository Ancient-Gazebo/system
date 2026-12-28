/**
 * What a species leaves to its player: a free rank in Charm or Deception, two ranks in non-career skills, one of two
 * talents. The OggDude importer puts the choices on the species (`flags.starwarsffg.speciesChoices`); a character that
 * gets such a species is asked, and what it answers is kept on its own copy (`speciesPicks`):
 *
 *   ranks, career skills   modifiers ("attr*" rows) of the copy, so they come and go with the species
 *   talents                a talent item, listed on the copy like the ones the species grants
 *   options not taken      their ability items are taken off the character again
 *
 * A choice left for later stays open: the species' sheet (Talents tab) has a button, which also changes an answer, and
 * a career landing on the character asks again (which skills are career skills is not known before).
 *
 * Copies made before 6.0.19 have no choices on them and are never asked: their ranks were put in by hand.
 *
 * Subspecies (Nikto, Aqualish, droid models) are one more choice; theirs may also hold abilities and natural weapons,
 * which are items flagged with the choice's key (`speciesChoice`).
 *
 * `speciesWeapons` are the natural weapons (claws, a bellow), created and deleted with the species.
 */
import { escapeHTML } from "./html.js";
import ModifierHelpers from "./modifiers.js";
import { markDeleted } from "./update-operators.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";

const SCOPE = "starwarsffg";
const CHOICES = "speciesChoices";
const PICKS = "speciesPicks";
const WEAPONS = "speciesWeapons";

const t = (key, data) => (data ? game.i18n.format(`SWFFG.SpeciesChoices.${key}`, data) : game.i18n.localize(`SWFFG.SpeciesChoices.${key}`));
const listOf = (value) => (Array.isArray(value) ? value : []);
const skillLabel = (key) => game.i18n.localize(CONFIG.FFG.skills?.[key]?.label ?? key);

/** One dialog at a time: a species and a career may land together. */
let queue = Promise.resolve();

export default class SpeciesChoices {
  static choices(item) {
    return listOf(item?.flags?.[SCOPE]?.[CHOICES]).filter((choice) => choice?.key && listOf(choice.options).length);
  }

  static pick(item, key) {
    return item?.flags?.[SCOPE]?.[PICKS]?.[key] ?? null;
  }

  /** What the species adds to (or takes off) its character's cybernetics cap, a subspecies' own figure once it is picked. */
  static cyberneticsCap(actor) {
    const species = actor?.items?.find((item) => item.type === "species");
    if (!species) return 0;
    let cap = Number(species.flags?.[SCOPE]?.cyberneticsCap) || 0;
    for (const choice of this.choices(species)) {
      const taken = this.pick(species, choice.key)?.option;
      cap += Number(choice.options.find((option) => option.name === taken)?.cybernetics) || 0;
    }
    return cap;
  }

  static isOpen(item) {
    return this.choices(item).some((choice) => !this.pick(item, choice.key));
  }

  /* -------------------------------------------- */
  /*  Asking                                      */
  /* -------------------------------------------- */

  /** The skills a character may take a free rank in. */
  static _skillsFor(actor, train) {
    return Object.entries(actor.system.skills ?? {})
      .filter(([key, skill]) => {
        if (!CONFIG.FFG.skills?.[key]) return false;
        if (train.kind === "career") return !!skill.careerskill;
        if (train.kind === "noncareer") return !skill.careerskill;
        return !train.type || skill.type === train.type;
      })
      .map(([key]) => ({ key, label: skillLabel(key) }))
      .sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang));
  }

  static _needsCareer(actor, choice) {
    if (actor.items.some((item) => item.type === "career")) return false;
    return listOf(choice.options).some((option) => listOf(option.train).some((train) => train.kind !== "type"));
  }

  /** What an option gives, in words. */
  static describe(option) {
    const parts = listOf(option.ranks).map((entry) => t("Rank", { skill: skillLabel(entry.skill), count: entry.rank }));
    parts.push(...listOf(option.career).map((skill) => t("Career", { skill: skillLabel(skill) })));
    parts.push(...listOf(option.talents).map((talent) => talent.name));
    parts.push(...listOf(option.abilities).map((ability) => ability.name), ...listOf(option.weapons).map((weapon) => weapon.name));
    parts.push(...listOf(option.train).map((train) => t(`Train.${train.kind === "type" && !train.type ? "any" : train.kind}`, { count: train.count, type: train.type ?? "" })));
    return parts.join(", ");
  }

  /**
   * Ask for the open choices (or all of them, to change an answer).
   * @param {Item} item         the character's own species
   * @param {object} [options]
   * @param {boolean} [options.all]
   */
  static ask(item, { all = false } = {}) {
    queue = queue.then(() => this._ask(item, all)).catch((err) => {
      CONFIG.logger.error("Species choices failed", err);
      ui.notifications.error(t("Failed"));
    });
    return queue;
  }

  static async _ask(item, all) {
    const actor = item?.actor;
    if (actor?.type !== "character" || !actor.items.has(item.id) || !actor.isOwner || !actor.verifyEditModeIsNotEnabled()) return;
    const choices = this.choices(item).filter((choice) => all || !this.pick(item, choice.key));
    if (!choices.length) return;

    const blocks = choices.map((choice, c) => {
      const locked = this._needsCareer(actor, choice);
      const current = this.pick(item, choice.key);
      const rows = choice.options.map((option, o) => {
        const checked = current ? current.option === option.name : choice.options.length === 1 && !locked;
        const selects = listOf(option.train).flatMap((train, n) => {
          const skills = this._skillsFor(actor, train);
          return Array.from({ length: train.count }, (_, i) => {
            const kept = current?.option === option.name ? current.skills?.[`${n}-${i}`] : null;
            return `<select name="skill-${c}-${o}-${n}-${i}" ${locked ? "disabled" : ""}><option value="">${escapeHTML(t("PickSkill"))}</option>${skills
              .map((skill) => `<option value="${escapeHTML(skill.key)}" ${skill.key === kept ? "selected" : ""}>${escapeHTML(skill.label)}</option>`)
              .join("")}</select>`;
          });
        });
        const gives = this.describe(option);
        return `<label class="ffg-career-power-option"><input type="radio" name="choice-${c}" value="${o}" ${checked ? "checked" : ""} ${locked ? "disabled" : ""}>
          <span class="ffg-career-power-name">${escapeHTML(option.name)}</span>
          <span class="ffg-career-power-note">${escapeHTML(gives)}</span></label>${selects.length ? `<div class="ffg-career-power-row">${selects.join("")}</div>` : ""}`;
      });
      return `<fieldset><legend>${escapeHTML(choice.name)}</legend>${locked ? `<p class="notes">${escapeHTML(t("CareerFirst"))}</p>` : ""}<div class="ffg-career-power-options">${rows.join("")}</div></fieldset>`;
    });

    const answer = await DialogV2.wait({
      window: { title: t("Title", { species: item.name }) },
      classes: ["dialog", SCOPE, "ffg-career-powers"],
      position: { width: 480 },
      content: `<p>${escapeHTML(t("Hint", { actor: actor.name, species: item.name }))}</p>${blocks.join("")}`,
      buttons: [
        { action: "choose", icon: "fa-solid fa-check", label: t("Choose"), default: true, callback: (_event, button) => ({ values: Object.fromEntries(new FormData(button.form)) }) },
        { action: "later", icon: "fa-solid fa-clock", label: t("Later") },
      ],
      rejectClose: false,
    });
    if (typeof answer !== "object" || !answer?.values) return;
    if (!actor.items.has(item.id) || !actor.verifyEditModeIsNotEnabled()) return;

    let left = false;
    for (const [c, choice] of choices.entries()) {
      const o = answer.values[`choice-${c}`];
      const option = o === undefined ? null : choice.options[Number(o)];
      if (!option) continue;
      const skills = {};
      let complete = true;
      for (const [n, train] of listOf(option.train).entries()) {
        for (let i = 0; i < train.count; i += 1) {
          const skill = answer.values[`skill-${c}-${o}-${n}-${i}`];
          // one rank in each: the same skill twice is one of the two still to be picked
          if (skill && !Object.values(skills).includes(skill)) skills[`${n}-${i}`] = skill;
          else complete = false;
        }
      }
      if (!complete) left = true;
      else await this.apply(item, choice, option, skills);
    }
    if (left) ui.notifications.warn(t("Unfinished"));
  }

  /* -------------------------------------------- */
  /*  Applying an answer                          */
  /* -------------------------------------------- */

  static async apply(item, choice, option, skills = {}) {
    const actor = item.actor;
    await this._undo(item, choice.key);
    const attributes = {};
    const stamp = Date.now();
    const row = (data) => {
      attributes[`attr${stamp}${Object.keys(attributes).length}${Math.floor(Math.random() * 90 + 10)}`] = data;
    };
    for (const entry of listOf(option.ranks)) row({ mod: entry.skill, modtype: "Skill Rank", value: entry.rank, exclude: false });
    for (const skill of Object.values(skills)) row({ mod: skill, modtype: "Skill Rank", value: 1, exclude: false });
    for (const skill of listOf(option.career)) row({ mod: skill, modtype: "Career Skill", value: true, exclude: false });
    for (const extra of Object.values(option.attributes ?? {})) row(extra);

    const talents = {};
    const created = [];
    for (const entry of listOf(option.talents)) {
      const talent = await this._talent(entry);
      if (!talent) {
        ui.notifications.warn(t("NoTalent", { talent: entry.name }));
        continue;
      }
      const data = talent.toObject();
      foundry.utils.setProperty(data, `flags.${SCOPE}.fromSpecies`, true);
      created.push(data);
      talents[talent.id] = { name: talent.name, source: talent.uuid, id: talent.id };
    }

    const flags = { [SCOPE]: { fromSpecies: item.id, speciesChoice: choice.key } };
    for (const ability of listOf(option.abilities)) created.push({ name: ability.name, type: "ability", system: { description: ability.description ?? "" }, flags });
    for (const weapon of listOf(option.weapons)) created.push(foundry.utils.mergeObject(foundry.utils.deepClone(weapon), { flags }));

    await item.update({
      system: { attributes, talents },
      [`flags.${SCOPE}.${PICKS}.${choice.key}`]: { option: option.name, skills, attributes: Object.keys(attributes), talents: Object.keys(talents) },
    });
    await ModifierHelpers.reconcileAttributeEffects(item);
    if (created.length) await actor.createEmbeddedDocuments("Item", created);
    await this._syncAbilities(item, choice, option);
  }

  /** Take an earlier answer back. */
  static async _undo(item, key) {
    const pick = this.pick(item, key);
    if (!pick) return;
    const names = listOf(pick.talents).map((id) => item.system.talents?.[id]?.name).filter(Boolean);
    const gone = names.map((name) => item.actor.items.find((other) => other.type === "talent" && other.name === name && other.flags?.[SCOPE]?.fromSpecies)?.id).filter(Boolean);
    gone.push(...item.actor.items.filter((other) => other.flags?.[SCOPE]?.speciesChoice === key && other.flags[SCOPE].fromSpecies === item.id).map((other) => other.id));
    const attributes = {};
    const talents = {};
    for (const attr of listOf(pick.attributes)) if (item.system.attributes?.[attr]) markDeleted(attributes, attr);
    for (const id of listOf(pick.talents)) if (item.system.talents?.[id]) markDeleted(talents, id);
    const stale = item.effects.filter((effect) => listOf(pick.attributes).includes(effect.name)).map((effect) => effect.id);
    await item.update({ system: { attributes, talents } });
    const left = stale.filter((id) => item.effects.has(id));
    if (left.length) await item.deleteEmbeddedDocuments("ActiveEffect", left);
    if (gone.length) await item.actor.deleteEmbeddedDocuments("Item", gone);
  }

  /** The talent an option names: this world's compendium by its OggDude key, else anything of that name. */
  static async _talent(entry) {
    const linked = entry.source ? await fromUuid(entry.source).catch(() => null) : null;
    if (linked) return linked;
    const pack = game.packs.get("world.oggdudetalents");
    const index = pack ? await pack.getIndex() : [];
    const found = [...index].find((row) => row.name === entry.name);
    if (found) return pack.getDocument(found._id);
    return game.items.find((item) => item.type === "talent" && item.name === entry.name) ?? null;
  }

  /** Every option became an ability item when the species landed: only the one taken stays. */
  static async _syncAbilities(item, choice, option) {
    if (choice.options.length < 2) return;
    const own = item.actor.items.filter((other) => other.type === "ability" && other.flags?.[SCOPE]?.fromSpecies === item.id);
    const others = new Set(choice.options.filter((other) => other !== option).map((other) => other.name));
    const gone = own.filter((ability) => others.has(ability.name)).map((ability) => ability.id);
    if (gone.length) await item.actor.deleteEmbeddedDocuments("Item", gone);
    if (own.some((ability) => ability.name === option.name)) return;
    const source = Object.values(item.system.abilities ?? {}).find((ability) => ability?.name === option.name);
    if (!source) return;
    await item.actor.createEmbeddedDocuments("Item", [{ name: source.name, type: "ability", system: { description: source.system?.description ?? "" }, flags: { [SCOPE]: { fromSpecies: item.id } } }]);
  }

  /* -------------------------------------------- */
  /*  Species landing on, and leaving, a sheet    */
  /* -------------------------------------------- */

  /** After the species' talents and abilities are on the character (swffg-main.js' createItem hook). */
  static async onCreate(item) {
    const actor = item.actor;
    if (actor?.type !== "character") return;
    if (item.type === "species") {
      const weapons = listOf(item.flags?.[SCOPE]?.[WEAPONS]).map((weapon) => {
        const data = foundry.utils.deepClone(weapon);
        foundry.utils.setProperty(data, `flags.${SCOPE}.fromSpecies`, item.id);
        return data;
      });
      if (weapons.length) await actor.createEmbeddedDocuments("Item", weapons);
      // a copy of another character's species brings that one's answers along with their modifiers
      for (const choice of this.choices(item)) {
        const option = choice.options.find((entry) => entry.name === this.pick(item, choice.key)?.option);
        if (option) await this._syncAbilities(item, choice, option);
      }
      await this.ask(item);
    } else if (item.type === "career") {
      const species = actor.items.find((other) => other.type === "species");
      if (species && this.isOpen(species)) await this.ask(species);
    }
  }

  /** Whether an item is a natural weapon this species brought. */
  static isWeaponOf(item, species) {
    return item.type === "weapon" && item.flags?.[SCOPE]?.fromSpecies === species.id;
  }

  /* -------------------------------------------- */
  /*  The species sheet                           */
  /* -------------------------------------------- */

  static sheetContext(item) {
    if (item?.type !== "species") return null;
    const choices = this.choices(item);
    const weapons = listOf(item.flags?.[SCOPE]?.[WEAPONS]).map((weapon) => weapon.name);
    if (!choices.length && !weapons.length) return null;
    return {
      canPick: item.actor?.type === "character" && item.isOwner && choices.length > 0,
      weapons: weapons.join(", "),
      choices: choices.map((choice) => {
        const pick = this.pick(item, choice.key);
        const skills = Object.values(pick?.skills ?? {}).map(skillLabel);
        return {
          name: choice.name,
          options: choice.options.map((option) => [option.name, this.describe(option)].filter(Boolean).join(": ")).join(" / "),
          picked: pick ? [pick.option, ...skills].join(", ") : null,
        };
      }),
    };
  }

  static activateSheet(sheet, html) {
    html.find("[data-species-choices]").on("click", (event) => {
      event.preventDefault();
      this.ask(sheet.object, { all: true });
    });
  }
}
