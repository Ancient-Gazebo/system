/**
 * Poisons and drugs (Edge of the Empire / Age of Rebellion, chapter V), used from the flask button on a gear row. What each
 * does is in config/ffg-substances.js; a poison that is not there is read from its text ("Hard Resilience check ... 5 wounds").
 *
 * A poison is given to a character, or put on a weapon (whose next damaging hit gives it: a button on the damage reactions
 * card). The victim's owner rolls the check to resist it, through a roll request; the outcome lands by itself. What goes on
 * for rounds ticks at the start of the victim's turns, on the active GM. A drug works at once, for as long as it says, and
 * leaves its after-effects when it wears off (never when it was cured).
 *
 * Talents: Potent Tinctures (+ Improved, Supreme), Blooded (+ Improved), Delayed Dose, Bad Trip, Neutralizer, Spice of Life (+
 * Improved); Just To Take The Edge Off... counts the drugs taken. Droids and whoever is immune cannot be poisoned or drugged.
 */
import { POISONS, DRUGS } from "../config/ffg-substances.js";
import { characteristicDiceFields } from "../config/ffg-modifiers.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import DiceHelpers from "./dice-helpers.js";
import RangeBands from "./range-bands.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import immune from "./immunities.js";
import PcForms from "./pc-forms.js";
import { askChoices, marker, mayUse, payDestiny, postLines, slug, stampUse, tokenOf, tokensNear } from "./talent-combat.js";
import { charOf, forceRating, mark, oneTarget, recover, rollTalentCheck, skillChanges, skillKeyOf } from "./talent-tactics.js";
import { involuntaryStrain } from "./talent-upgrades.js";
import { postReactions } from "./talent-reactions.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { MARKER, STATUS, strainTrack } from "./status-effects.js";
import { currentCombatant, turnKey } from "./combat-turns.js";
import { escapeHTML } from "./html.js";
import CheckOutcome from "../dice/check-outcome.js";

const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Substances.${key}`, data) : game.i18n.localize(`SWFFG.Substances.${key}`));
const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const SKILL_DIFFICULTIES = { easy: 1, average: 2, hard: 3, daunting: 4, formidable: 5 };
const POISON_IMG = "icons/svg/poison.svg";
const DRUG_IMG = "icons/svg/pill.svg";
const COATED = "coated";
const nameKey = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\bsynthetic\b|\bstandard\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });
const playerFor = (actor) => game.users.find((user) => user.active && !user.isGM && actor?.testUserPermission(user, "OWNER")) ?? null;
/** Whether two characters are on different sides. */
function foes(a, b) {
  if (!a || !b || a.uuid === b.uuid) return false;
  const [one, two] = [a, b].map((actor) => tokenOf(actor)?.document?.disposition ?? actor.prototypeToken?.disposition);
  return a.hasPlayerOwner !== b.hasPlayerOwner || (one !== undefined && two !== undefined && one !== two);
}
/** "5 wounds and 2 strain" */
const harm = (actor, wounds, strain) => t(wounds && strain ? "Done.Harm" : wounds ? "Done.HarmWounds" : "Done.HarmStrain", { name: actor.name, wounds, strain });
/** A value of the actor's without what the marker of an earlier dose adds to it. */
const without = (effect, path, value) => value - (effect?.changes ?? []).filter((change) => change.key === path && change.type === AE_TYPES.ADD).reduce((sum, change) => sum + (Number(change.value) || 0), 0);
/** The substance records on an actor's markers. */
const flagsOf = (actor) => [...(actor?.effects ?? [])].filter((effect) => !effect.disabled && effect.flags?.starwarsffg?.substance).map((effect) => ({ effect, flags: effect.flags.starwarsffg }));

/** An Active Effect change list for `{chars | skills | all, field, value}` entries. */
function changesFor(actor, dice = []) {
  const byCharacteristic = Object.values(characteristicDiceFields);
  return dice.flatMap(({ chars, skills, all, field, value }) => {
    if (all) return skillChanges(actor, field, value);
    if (skills) return skillChanges(actor, field, value, skills);
    if (byCharacteristic.includes(field)) return chars.map((name) => ({ key: `system.characteristics.${name}.dice.${field}`, type: AE_TYPES.ADD, value: String(value) }));
    return Object.entries(actor?.system?.skills ?? {})
      .filter(([, skill]) => chars.includes(skill?.characteristic))
      .map(([key]) => ({ key: `system.skills.${key}.${field}`, type: AE_TYPES.ADD, value: String(value) }));
  });
}

export default class Substances {
  static get enabled() {
    return game.settings.get("starwarsffg", "enableSubstances");
  }

  static handles(key) {
    return String(key ?? "").startsWith("po-");
  }

  /* -------------------------------------------- */
  /*  What an item is                             */
  /* -------------------------------------------- */

  /** @returns {?{name: string, kind: "poison"|"drug", spec: object}} */
  static profile(item) {
    if (item?.type !== "gear") return null;
    const key = nameKey(item.name);
    const name = String(item.name).replace(/\s*\([^)]*\)\s*$/, "").trim();
    if (POISONS[key]) return { name, kind: "poison", spec: POISONS[key] };
    if (DRUGS[key]) return { name, kind: "drug", spec: DRUGS[key] };
    if (Number(item.flags?.starwarsffg?.config?.medicalType) > 0) return null;
    const spec = this.read(`${item.name}. ${item.system?.description ?? ""}`);
    return spec ? { name, kind: "poison", spec } : null;
  }

  /** A poison's numbers out of its words, or null when it states no check to resist it. */
  static read(html) {
    const text = String(html ?? "")
      .replace(/<span[^>]*class="[^"]*\b(threat|despair)\b[^"]*"[^>]*>[^<]*<\/span>/gi, " [$1] ")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ");
    if (!/\b(poison|toxin|venom|neurotoxin|sedative|tranquili[sz]er)\w*/i.test(text) || /\bantidote|antivenom\b/i.test(text)) return null;
    // "If the target fails (the check) ..." has to be there: a scanner that finds poisons is none
    if (!/\b(fail|resist)/i.test(text)) return null;
    const check = /\b(Easy|Average|Hard|Daunting|Formidable)\b[^.]{0,30}?\b(Resilience|Discipline)\b/i.exec(text);
    if (!check) return null;
    const count = (word) => ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 })[String(word).toLowerCase()] ?? nat(word);
    const number = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)";
    const find = (what) => count(new RegExp(`\\b(?:suffers?|inflicts?|takes?|deals?)\\s+${number}\\s+(?:additional\\s+)?${what}`, "i").exec(text)?.[1] ?? 0);
    const threat = new RegExp(`${number}\\s+(?:additional\\s+|more\\s+)?(strain|wounds?)\\s+(?:for\\s+(?:each|every)|per)\\s+(?:\\[threat\\]|\\[TH\\w*\\]|threat)`, "i").exec(text) ?? new RegExp(`(?:\\[threat\\]|\\[TH\\w*\\]|threat)[^.]{0,40}?inflicts?\\s+${number}\\s+(?:additional\\s+)?(strain|wounds?)`, "i").exec(text);
    const rounds = (what) => (new RegExp(`\\b${what}`, "i").test(text) ? count(new RegExp(`\\b${what}[^.]*?${number}\\s+rounds?`, "i").exec(text)?.[1] ?? 1) || 1 : 0);
    const spec = { difficulty: [SKILL_DIFFICULTIES[check[1].toLowerCase()], SKILL_DIFFICULTIES[check[1].toLowerCase()]], wounds: find("wounds?"), strain: find("strain"), stagger: rounds("stagger(?:ed|s)?"), immobilize: rounds("immobili[sz]e(?:d|s)?") };
    if (/discipline/i.test(check[2])) spec.skill = "Discipline";
    if (threat) spec.perThreat = { [/strain/i.test(threat[2]) ? "strain" : "wounds"]: count(threat[1]) };
    return spec.wounds || spec.strain || spec.stagger || spec.immobilize ? spec : null;
  }

  /** Whether an actor is poisoned: Exploit Weakness and Neutralizer ask. */
  static poisoned(actor) {
    return flagsOf(actor).some(({ flags }) => flags.substance.kind === "poison");
  }

  /** The drugs an actor is under. */
  static drugged(actor) {
    return flagsOf(actor).filter(({ flags }) => flags.substance.kind === "drug");
  }

  /** A flag any of the actor's substances carries, or null. */
  static carries(actor, key) {
    for (const { flags } of flagsOf(actor)) if (flags[key] !== undefined) return flags[key];
    return null;
  }

  /* -------------------------------------------- */
  /*  Using one                                   */
  /* -------------------------------------------- */

  /** The flask button: ask who gets it, take the doses and do it. */
  static async use(actor, item) {
    if (!this.enabled || !actor?.isOwner) return;
    const profile = this.profile(item);
    if (!profile) return;
    const stack = nat(item.system?.quantity?.value);
    if (stack < 1) return ui.notifications.warn(t("Errors.None", { item: item.name }));
    const perItem = Math.max(1, nat(/\((\d+)[- ]?doses?/i.exec(item.name)?.[1]));
    const opened = nat(item.flags?.starwarsffg?.dosesLeft) || perItem;
    const available = opened + (stack - 1) * perItem;
    const own = tokenOf(actor);
    const poison = profile.kind === "poison";
    const targeted = [...(game.user.targets ?? [])].filter((token) => token.actor && token.actor.type !== "vehicle" && token.actor.uuid !== actor.uuid);
    const near = own ? tokensNear(own, { side: "any", band: "engaged" }).filter((token) => token.actor && token.actor.type !== "vehicle" && !targeted.includes(token)) : [];
    const choices = [{ value: actor.uuid, label: actor.name, checked: !poison || !targeted.length }, ...[...targeted, ...near].map((token, index) => ({ value: token.actor.uuid, label: token.name, checked: poison && index === 0 && targeted.length > 0 }))];
    const weapons = poison && !profile.spec.note ? actor.items.filter((entry) => entry.type === "weapon") : [];
    const many = available > 1 && (profile.spec.ryll || (poison && profile.spec.difficulty[1] !== profile.spec.difficulty[0]));
    const row = (label, field) => `<div class="form-group"><label>${escapeHTML(label)}</label>${field}</div>`;
    const extra = [
      weapons.length ? row(t("Ask.Weapon"), `<select name="weapon"><option value="">${escapeHTML(t("Ask.NoWeapon"))}</option>${weapons.map((weapon) => `<option value="${weapon.id}">${escapeHTML(weapon.name)}</option>`).join("")}</select>`) : "",
      many ? row(t("Ask.Doses", { count: available }), `<input type="number" name="doses" min="1" max="${available}" value="1" />`) : "",
      poison && TalentAutomation.enabled && talentRanks(actor, "Pick Your Poison") > 0 ? row(t("Ask.Concentrated"), `<select name="concentrated"><option value="">${escapeHTML(t("Ask.No"))}</option><option value="1">${escapeHTML(t("Ask.Yes"))}</option></select>`) : "",
    ].join("");
    const picked = await askChoices({ title: profile.name, hint: t(poison ? "Ask.Poison" : "Ask.Drug"), choices, one: true, extra });
    if (!picked) return;
    const doses = Math.clamp(nat(picked.form.doses) || 1, 1, available);
    const target = await fromUuid(picked.values[0] ?? actor.uuid);
    const weapon = picked.form.weapon ? actor.items.get(picked.form.weapon) : null;
    if (!target && !weapon) return;
    if (!weapon && immune(target, "poison")) return ui.notifications.warn(t("Errors.Immune", { name: target.name, item: profile.name }));
    if (profile.spec.force && !(forceRating(target) > 0)) return ui.notifications.warn(t("Errors.NoForce", { name: target.name }));
    // read again: the question may have stood open
    const fresh = actor.items.get(item.id);
    if (!fresh || nat(fresh.system?.quantity?.value) < 1) return;
    const cure = profile.spec.heal || profile.spec.antivenom ? await this._cure(target, profile) : null;
    if (cure === false) return;
    await this._take(fresh, doses, opened, perItem);
    const by = actor.uuid;
    if (cure) return postLines([cure], { speaker: speakerOf(actor), icon: "fa-solid fa-flask" });
    if (weapon) {
      await weapon.update({ [`flags.starwarsffg.${COATED}`]: { name: profile.name, spec: profile.spec, doses, by, concentrated: !!picked.form.concentrated } });
      return postLines([t("Done.Coated", { name: actor.name, poison: profile.name, weapon: weapon.name })], { speaker: speakerOf(actor), icon: "fa-solid fa-flask" });
    }
    if (poison) return this.expose(target, { name: profile.name, spec: profile.spec, doses, by, concentrated: !!picked.form.concentrated });
    return this.drug(target, profile, { by, doses });
  }

  static async _take(item, doses, opened, perItem) {
    const total = opened + (nat(item.system?.quantity?.value) - 1) * perItem - doses;
    if (total <= 0) return item.delete();
    const quantity = Math.ceil(total / perItem);
    const left = total - (quantity - 1) * perItem;
    return item.update({ "system.quantity.value": quantity, ...(perItem > 1 ? { "flags.starwarsffg.dosesLeft": left } : {}) });
  }

  /** A potion that mends an injury, an antivenom. @returns {Promise<string|false>} the line, or false when there is nothing to mend */
  static async _cure(target, { name, spec }) {
    if (spec.antivenom) {
      const wracked = target.items.find((item) => item.type === "criticalinjury" && item.flags?.starwarsffg?.wracking);
      if (wracked) await applyToTargetActor(target, { type: "heal-crit", itemIds: [wracked.id] });
      else await mark(target, { key: "talent-drug-antivenom", name: t("Marker.Antivenom"), img: DRUG_IMG, flags: { substance: { kind: "cure", name }, antivenom: 3 }, life: { encounter: true } });
      return t(wracked ? "Done.Healed" : "Done.Antivenom", { name: target.name, item: name, crit: wracked?.name ?? "" });
    }
    const crits = target.items.filter((item) => item.type === "criticalinjury" && nat(item.system?.severity) <= spec.heal.severity);
    if (!crits.length) return void ui.notifications.warn(t("Errors.NoCrit", { name: target.name })) ?? false;
    const picked = crits.length === 1 ? { values: [crits[0].id] } : await askChoices({ title: name, choices: crits.map((crit, index) => ({ value: crit.id, label: crit.name, checked: !index })), one: true });
    const crit = target.items.get(picked?.values?.[0]);
    if (!crit) return false;
    await applyToTargetActor(target, { type: "heal-crit", itemIds: [crit.id] });
    return t("Done.Healed", { name: target.name, item: name, crit: crit.name });
  }

  /* -------------------------------------------- */
  /*  Drugs                                       */
  /* -------------------------------------------- */

  static async drug(target, { name, spec }, { by = null, doses = 1 } = {}) {
    if (spec.species && !target.items.some((item) => item.type === "species" && normalize(item.name).includes(spec.species))) ui.notifications.info(t("Errors.Species", { item: name }));
    const key = `talent-drug-${slug(name)}`;
    const again = marker(target, key);
    const lines = [t("Done.Took", { name: target.name, item: name })];
    const deltas = [];
    if (spec.now?.recover) {
      const count = await recover(target, "strain", Number.isFinite(spec.now.recover) ? spec.now.recover : nat(target.system?.stats?.strain?.value));
      if (count) lines.push(t("Done.Recovered", { name: target.name, count }));
    }
    const track = strainTrack(target, true);
    if (spec.now?.strain && track) deltas.push({ path: `system.stats.${track}.value`, delta: spec.now.strain });
    if (spec.now?.conflict && target.system?.conflict !== undefined) deltas.push({ path: "system.conflict.value", delta: spec.now.conflict });
    if (deltas.length) await applyToTargetActor(target, { type: "damage", deltas });
    if (spec.now?.strain) lines.push(t("Done.Strain", { name: target.name, count: spec.now.strain }));
    if (spec.now?.conflict) lines.push(t("Done.Conflict", { name: target.name, count: spec.now.conflict }));

    const changes = changesFor(target, spec.during?.dice);
    for (const [which, value] of Object.entries(spec.during?.characteristics ?? {})) {
      if (value > 0 && without(again, `system.characteristics.${which}.value`, charOf(target, which)) >= 6) lines.push(t("Done.AtSix", { name: target.name, characteristic: which }));
      else changes.push({ key: `system.characteristics.${which}.value`, type: AE_TYPES.ADD, value: String(value) });
    }
    for (const [path, value] of Object.entries(spec.during?.stats ?? {})) changes.push({ key: `system.stats.${path}`, type: AE_TYPES.ADD, value: String(value) });
    if (spec.during?.forceRating && forceRating(target) > 0) changes.push({ key: "system.stats.forcePool.max", type: AE_TYPES.ADD, value: String(spec.during.forceRating) });

    const flags = { substance: { kind: "drug", name, by }, ...(spec.flags ?? {}) };
    if (spec.after) flags.substanceAfter = spec.after;
    if (spec.ryll || spec.painless) {
      const crits = target.items.filter((item) => item.type === "criticalinjury" && !item.flags?.starwarsffg?.critSuppressed && (spec.painless || nat(item.system?.severity) <= (doses > 1 ? 3 : 2)));
      let ids = crits.map((item) => item.id);
      if (spec.ryll && ids.length > 1) ids = (await askChoices({ title: name, hint: t("Ask.Crit"), choices: crits.map((crit, index) => ({ value: crit.id, label: crit.name, checked: !index })), one: true }))?.values ?? [];
      if (ids.length) {
        flags.forceCrits = [...(again?.flags?.starwarsffg?.forceCrits ?? []), ...ids];
        await this._asOwner(target, { ignore: ids });
        lines.push(t("Done.Painless", { name: target.name, crits: ids.map((id) => target.items.get(id)?.name).join(", ") }));
      }
    }
    const lasts = spec.lasts ?? "encounter";
    const life = lasts === "encounter" ? { encounter: true } : lasts === "session" ? { session: true } : lasts === "nextTurn" ? { untilEndOfNextTurn: true, turnOf: target.uuid } : { rounds: lasts };
    await mark(target, { key, name, img: DRUG_IMG, changes, flags, life });
    if (spec.also) await this._session(target, name, spec.also.session, spec.also.flags, by);
    if (spec.note) lines.push(t(`Note.${spec.note}`, { name: target.name }));
    await postLines(lines, { speaker: speakerOf(target), icon: "fa-solid fa-pills" });
    if (target.isOwner) await PcForms.tookDrug(target);
  }

  /** What stays for the rest of the session: one marker for each dose. */
  static async _session(target, name, dice, flags = {}, by = null) {
    await mark(target, { key: `talent-drugafter-${slug(name)}-${foundry.utils.randomID(6)}`, name: t("Marker.After", { name }), img: "icons/svg/downgrade.svg", changes: changesFor(target, dice), flags: { substance: { kind: "after", name, by }, ...flags }, life: { session: true } });
  }

  /** A drug wearing off: on the active GM, when its marker goes without having been cured. */
  static async _woreOff(effect) {
    const actor = effect.parent;
    const { substance, substanceAfter: after } = effect.flags.starwarsffg;
    const lines = [t("Done.WoreOff", { name: actor.name, item: substance.name })];
    if (after.session) {
      await this._session(actor, substance.name, after.session, {}, substance.by);
      lines.push(t("Done.Aftermath", { name: actor.name }));
    }
    const deltas = [];
    if (after.wounds) deltas.push({ path: "system.stats.wounds.value", delta: after.wounds });
    const track = strainTrack(actor, true);
    if (after.strain && track) deltas.push({ path: `system.stats.${track}.value`, delta: after.strain });
    if (deltas.length) {
      await applyToTargetActor(actor, { type: "damage", deltas });
      lines.push(harm(actor, nat(after.wounds), nat(after.strain)));
    }
    await postLines(lines, { speaker: speakerOf(actor), icon: "fa-solid fa-face-dizzy" });
    if (after.crash) await this.expose(actor, { name: substance.name, spec: { difficulty: [2, 2], crash: after.crash }, doses: 1, by: null });
  }

  /* -------------------------------------------- */
  /*  Poisons                                     */
  /* -------------------------------------------- */

  /** Dice the victim's own talents and equipment give against poison. */
  static _against(actor, poison) {
    const out = { boost: 0, names: [] };
    const blooded = TalentAutomation.enabled && !poison.spec.crash ? talentRanks(actor, "Blooded") : 0;
    if (blooded) {
      out.boost += blooded;
      out.names.push("Blooded");
    }
    const antivenom = nat(this.carries(actor, "antivenom"));
    if (antivenom && poison.spec.critItem === "wrackingVenom") {
      out.boost += antivenom;
      out.names.push(t("Marker.Antivenom"));
    }
    return out;
  }

  /** Have a character resist a poison: whoever plays them rolls. */
  static async expose(target, poison) {
    if (immune(target, "poison")) return postLines([t("Errors.Immune", { name: target.name, item: poison.name })], { speaker: speakerOf(target), icon: "fa-solid fa-flask" });
    const by = poison.by ? await fromUuid(poison.by) : null;
    const spec = poison.spec;
    const base = spec.difficulty[poison.doses > 1 ? 1 : 0];
    const foe = foes(by, target);
    const potent = foe && TalentAutomation.enabled ? talentRanks(by, "Potent Tinctures") : 0;
    const request = {
      actorUuid: target.uuid,
      skill: skillKeyOf(target, spec.skill ?? "Resilience") ?? spec.skill ?? "Resilience",
      difficulty: base + nat(poison.harder),
      upgrades: nat(spec.upgrades) + potent,
      label: t(spec.crash ? "Label.Crash" : "Label.Resist", { name: poison.name }) + (potent ? ` (Potent Tinctures)` : ""),
      hazard: { kind: "poison", poison: { ...poison, spec: JSON.parse(JSON.stringify(spec)) } },
    };
    const player = playerFor(target);
    const roller = player ?? (target.isOwner ? game.user : game.users.activeGM);
    if (!roller) return ui.notifications.warn(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    if (roller.isSelf) return this.openRoll(request);
    const { default: RollRequestApp } = await import("../apps/roll-request.js");
    return RollRequestApp.send({ ...request, userId: roller.id });
  }

  static async openRoll(request) {
    const actor = await fromUuid(request.actorUuid);
    if (!actor?.isOwner) return ui.notifications.warn(game.i18n.localize("SWFFG.RollRequest.Errors.NotOwner"));
    const poison = request.hazard.poison;
    const help = this._against(actor, poison);
    // an Antidote Set takes two dice off the difficulty, never below Easy
    const antidote = poison.spec.crash ? null : actor.items.find((item) => item.type === "gear" && /\bantidote set\b/i.test(item.name) && nat(item.system?.quantity?.value) > 0);
    let difficulty = nat(request.difficulty);
    if (antidote) {
      const use = await askChoices({ title: antidote.name, hint: t("Ask.Antidote"), choices: [{ value: "yes", label: t("Ask.UseAntidote"), checked: true }] });
      if (use?.values.length) {
        difficulty = Math.max(1, difficulty - 2);
        help.names.push(antidote.name);
      }
    }
    const rolled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: request.skill, baseDifficulty: difficulty });
    rolled.dicePool.upgradeDifficulty(nat(request.upgrades));
    rolled.dicePool.boost += help.boost;
    if (poison.concentrated) rolled.dicePool.failure += 1;
    const label = game.i18n.localize(rolled.label ?? request.skill);
    await DiceHelpers.displayRollDialog(
      await actor.sheet.getData(),
      rolled.dicePool,
      `${game.i18n.localize("SWFFG.Rolling")} ${label}: ${actor.name}`,
      rolled.label ?? request.skill,
      { name: label, type: "skill" },
      `${request.label}${help.names.length ? ` (${help.names.join(", ")})` : ""}`,
      undefined,
      {
        messageFlags: { poisonRoll: { actorUuid: actor.uuid, name: poison.name } },
        outcome: { type: "poison", data: { actorUuid: actor.uuid, poison } },
      }
    );
  }

  /** What a check to resist came to. */
  static async _onRolled(actor, poison, { message, ffg }) {
    const { spec } = poison;
    const threat = nat(ffg.threat);
    const despair = nat(ffg.despair);
    const failed = !(nat(ffg.success) > 0);
    if (spec.crash) {
      const strain = Math.max(0, spec.crash - nat(ffg.success) - Math.floor(nat(ffg.advantage) / 2));
      const track = strainTrack(actor, true);
      if (strain && track) await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: strain });
      return postLines([t("Done.Strain", { name: actor.name, count: strain })], { speaker: speakerOf(actor), icon: "fa-solid fa-face-dizzy" });
    }
    const outcome = { poison, failed, threat, despair, checkId: message.id };
    const by = poison.by ? await fromUuid(poison.by) : null;
    const talents = TalentAutomation.enabled && by && by.uuid !== actor.uuid;
    // Delayed Dose: whoever gave it decides whether it works now or later
    if (failed && talents && talentRanks(by, "Delayed Dose") > 0) {
      const row = (reaction, key) => ({ reaction, actorUuid: by.uuid, victimUuid: actor.uuid, outcome, group: "dose", label: t(key, { name: actor.name, poison: poison.name }) });
      return postReactions([row("po-now", "React.Now"), row("po-delay", "React.Delay")], { speaker: speakerOf(actor), intro: t("Done.Failed", { name: actor.name, poison: poison.name }) });
    }
    return this.land(actor, outcome);
  }

  /** The outcome lands on the victim. */
  static async land(actor, { poison, failed, threat = 0, despair = 0 }) {
    const { spec, name } = poison;
    const by = poison.by ? await fromUuid(poison.by) : null;
    const talents = TalentAutomation.enabled && by && by.uuid !== actor.uuid;
    const shorter = TalentAutomation.enabled ? talentRanks(actor, "Blooded") : 0;
    const long = (rounds) => Math.max(1, rounds - shorter);
    const lines = [t(failed ? "Done.Failed" : "Done.Resisted", { name: actor.name, poison: name })];
    const wounds = (failed ? nat(spec.wounds) : 0) + threat * nat(spec.perThreat?.wounds);
    const inflicted = (failed ? nat(spec.strain) : 0) + threat * nat(spec.perThreat?.strain);
    await this._harm(actor, wounds, inflicted, lines);
    const rows = [];
    const crit = (bonus, why) => rows.push({ reaction: "po-crit", actorUuid: actor.uuid, bonus, group: why ? "despair" : undefined, label: t("React.Crit", { name: actor.name, bonus, why: why ? ` (${why})` : "" }) });
    if (failed) {
      const flags = { substance: { kind: "poison", name, by: poison.by ?? null }, ...(spec.flags ?? {}) };
      const changes = changesFor(actor, spec.changes);
      const again = marker(actor, `talent-drug-${slug(name)}`);
      for (const which of spec.zero ?? []) {
        const key = `system.characteristics.${which}.value`;
        changes.push({ key, type: AE_TYPES.ADD, value: String(-without(again, key, charOf(actor, which))) });
      }
      if (spec.half) for (const track of ["wounds", "strain"]) if (nat(actor.system?.stats?.[track]?.max)) changes.push({ key: `system.stats.${track}.max`, type: AE_TYPES.ADD, value: String(-Math.floor(without(again, `system.stats.${track}.max`, nat(actor.system.stats[track].max)) / 2)) });
      let ticks = spec.ticks ? [...spec.ticks] : null;
      if (ticks && spec.tickPerThreat) for (let i = 0; i < threat; i++) ticks.push({ ...ticks.at(-1) });
      if (ticks) ticks = ticks.slice(0, long(ticks.length));
      if (ticks) flags.substanceTicks = ticks;
      if (spec.again) flags.substanceAgain = { poison: { ...poison, spec: { ...spec, again: 0 } }, rounds: long(spec.again) };
      await mark(actor, { key: `talent-drug-${slug(name)}`, name: t("Marker.Poisoned", { name }), img: POISON_IMG, changes, flags, life: { encounter: true } });
      if (spec.stagger) await this._status(actor, "staggered", long(spec.stagger), lines);
      if (spec.immobilize) await this._status(actor, "immobilized", long(spec.immobilize), lines);
      if (spec.crit) crit(nat(spec.crit.bonus) + threat * nat(spec.crit.perThreat));
      if (spec.critItem) {
        await applyToTargetActor(actor, { type: "crit", items: [{ name: t("Wracking.Name"), type: "criticalinjury", img: POISON_IMG, system: { description: t("Wracking.Text"), severity: 3 }, flags: { starwarsffg: { wracking: true } } }] });
        lines.push(t("Done.Wracked", { name: actor.name }));
      }
      if (spec.note) lines.push(t(`Note.${spec.note}`, { name: actor.name }));
      if (ticks && !game.combat?.started) rows.push({ reaction: "po-tick", actorUuid: actor.uuid, marker: `talent-drug-${slug(name)}`, label: t("React.Tick", { name: actor.name, poison: name }) });
    }
    if (spec.sluggish && threat >= 3) await this._status(actor, "staggered", 1, lines);
    else if (spec.sluggish && threat) {
      await mark(actor, { key: "talent-drug-sluggish", name: t("Marker.Sluggish"), img: "icons/svg/daze.svg", flags: { critRestrict: { noFreeManeuver: true } }, life: { untilEndOfNextTurn: true, turnOf: actor.uuid } });
      lines.push(t("Done.Sluggish", { name: actor.name }));
    }
    if (despair) {
      if (spec.perDespair?.immobilize) await this._status(actor, "immobilized", spec.perDespair.immobilize, lines);
      else rows.push({ reaction: "po-again", actorUuid: actor.uuid, group: "despair", poison, label: t("React.Again", { name: actor.name, poison: name }) });
      if (talents && talentRanks(by, "Potent Tinctures (Improved)") > 0) crit(10 * charOf(by, "Cunning") * despair, "Potent Tinctures");
    }
    if (!failed && talents && foes(by, actor) && talentRanks(by, "Potent Tinctures (Supreme)") > 0) rows.push({ reaction: "po-reroll", actorUuid: by.uuid, victimUuid: actor.uuid, poison, label: t("React.Reroll", { name: actor.name }) });
    await postLines(lines, { speaker: speakerOf(actor), icon: "fa-solid fa-flask" });
    await postReactions(rows, { speaker: speakerOf(actor) });
  }

  /** Wounds and strain a poison does: no soak. */
  static async _harm(actor, wounds, strain, lines) {
    const deltas = [];
    const more = strain || wounds ? this.wracked(actor) : 0;
    if (wounds) deltas.push({ path: "system.stats.wounds.value", delta: wounds + more });
    const track = strain ? strainTrack(actor, true) : null;
    const suffered = strain ? involuntaryStrain(actor, strain) : { amount: 0 };
    if (track) deltas.push({ path: `system.stats.${track}.value`, delta: suffered.amount });
    if (!deltas.length) return;
    await applyToTargetActor(actor, { type: "damage", deltas });
    lines.push(harm(actor, wounds ? wounds + more : 0, suffered.amount));
    if (suffered.note) lines.push(suffered.note);
  }

  /** Wracking Venom: two more wounds or strain each time any are suffered. */
  static wracked(actor) {
    return 2 * [...(actor?.items ?? [])].filter((item) => item.type === "criticalinjury" && item.flags?.starwarsffg?.wracking && !item.flags.starwarsffg.critSuppressed).length;
  }

  static async _status(actor, which, rounds, lines) {
    if (which === "staggered") await mark(actor, { key: MARKER.staggered, name: game.i18n.localize("SWFFG.Status.Staggered"), img: "icons/svg/daze.svg", life: { rounds } });
    else await mark(actor, { statusId: STATUS.immobilized, life: { rounds } });
    lines.push(t(which === "staggered" ? "Done.Staggered" : "Done.Immobilized", { name: actor.name, count: rounds }));
  }

  /** The start of a victim's turn: what goes on for rounds, strain a drug costs, and a poison to resist again. */
  static async tick(actor) {
    for (const { effect, flags } of flagsOf(actor)) {
      const lines = [];
      if (flags.drain) {
        await this._harm(actor, 0, nat(flags.drain.strain), lines);
      }
      if (Array.isArray(flags.substanceTicks)) {
        const [now, ...rest] = flags.substanceTicks;
        if (now) await this._harm(actor, nat(now.wounds), nat(now.strain), lines);
        if (rest.length) await effect.update({ "flags.starwarsffg.substanceTicks": rest });
        else await effect.delete();
      }
      if (flags.substanceAgain) {
        const { poison, rounds } = flags.substanceAgain;
        if (rounds > 1) await effect.update({ "flags.starwarsffg.substanceAgain.rounds": rounds - 1 });
        else await effect.delete();
        await this.expose(actor, poison);
      }
      if (lines.length) await postLines([`${flags.substance.name}: ${lines.join(" ")}`], { speaker: speakerOf(actor), icon: "fa-solid fa-flask" });
    }
  }

  /** The coated weapon's row for a hit that did damage (helpers/talent-reactions.js). */
  static hitRows(message, target, wounds) {
    const flags = message?.rolls?.[0]?.data?.flags?.starwarsffg;
    const uuid = flags?.uuid ?? flags?.ffgUuid ?? null;
    const weapon = uuid ? fromUuidSync(uuid, { strict: false }) : null;
    const coat = weapon?.flags?.starwarsffg?.[COATED];
    if (!this.enabled || !coat || !(wounds > 0) || !target || immune(target, "poison")) return [];
    return [{ reaction: "po-coated", actorUuid: weapon.actor?.uuid ?? target.uuid, victimUuid: target.uuid, weaponUuid: uuid, label: t("React.Coated", { name: target.name, poison: coat.name }) }];
  }

  /** A button on a reactions card. @returns {Promise<string[]|false>} */
  static async react(row, actor) {
    const victim = row.victimUuid ? await fromUuid(row.victimUuid) : actor;
    switch (row.reaction) {
      case "po-now":
        // part of what the check did: a reroll takes it back as well
        await CheckOutcome.extend(row.outcome.checkId, () => this.land(victim, row.outcome));
        return [];
      case "po-delay":
        await CheckOutcome.extend(row.outcome.checkId, () => mark(actor, { key: `talent-drug-delayed-${foundry.utils.randomID(6)}`, name: t("Marker.Delayed", { name: victim.name, poison: row.outcome.poison.name }), img: POISON_IMG, flags: { delayed: { victimUuid: victim.uuid, outcome: row.outcome } }, life: { session: true } }));
        return [t("Done.Delayed", { poison: row.outcome.poison.name })];
      case "po-crit": {
        const { ApplyCrit } = await import("./apply-crit.js");
        await ApplyCrit.openRoller(actor, { bonus: nat(row.bonus) });
        return [];
      }
      case "po-tick":
        await this.tick(actor);
        return [];
      case "po-again":
        if (game.combat?.started) await mark(actor, { key: `talent-drug-again-${foundry.utils.randomID(6)}`, name: t("Marker.Again", { name: row.poison.name }), img: POISON_IMG, flags: { substance: { kind: "poison", name: row.poison.name }, substanceAgain: { poison: row.poison, rounds: 1 } }, life: { encounter: true } });
        else await this.expose(actor, row.poison);
        return [t("Done.Again", { name: actor.name, poison: row.poison.name })];
      case "po-reroll": {
        if (!(await mayUse(actor, "Potent Tinctures (Supreme)", "session"))) return false;
        await payDestiny(actor);
        await stampUse(actor, "Potent Tinctures (Supreme)", "session");
        await this.expose(victim, row.poison);
        return [t("Done.Reroll", { name: actor.name, foe: victim.name })];
      }
      // an attacker's venom (helpers/traits.js)
      case "po-trait":
        await this.expose(victim, row.poison);
        return [];
      case "po-coated": {
        const weapon = await fromUuid(row.weaponUuid);
        const coat = weapon?.flags?.starwarsffg?.[COATED];
        if (!coat) return false;
        await weapon.unsetFlag("starwarsffg", COATED);
        await this.expose(victim, coat);
        return [];
      }
    }
    return false;
  }

  /* -------------------------------------------- */
  /*  Talents around them                         */
  /* -------------------------------------------- */

  static pilotEntries(actor) {
    if (!this.enabled || !TalentAutomation.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, icon) => out.push({ key: `po-${key}`, talent, label: talent, icon, tooltip: t(`Pilot.${key}`) });
    if (talentRanks(actor, "Blooded (Improved)") > 0) entry("blooded", "Blooded (Improved)", "fa-solid fa-droplet");
    if (talentRanks(actor, "Bad Trip") > 0) entry("badTrip", "Bad Trip", "fa-solid fa-face-dizzy");
    if (this._delayed(actor).length) entry("delayed", "Delayed Dose", "fa-solid fa-hourglass-end");
    return out;
  }

  static _delayed(actor) {
    return [...(actor?.effects ?? [])].filter((effect) => effect.flags?.starwarsffg?.delayed);
  }

  static async run(actor, key, pilot = {}) {
    switch (key) {
      case "po-blooded":
        return rollTalentCheck(actor, { key, talent: "Blooded (Improved)", skills: ["Resilience"], difficulty: Math.max(0, 3 - talentRanks(actor, "Blooded")), boost: talentRanks(actor, "Blooded"), pilot });
      case "po-badTrip": {
        if (!(await mayUse(actor, "Bad Trip", "session"))) return;
        const target = oneTarget("Bad Trip");
        if (!target?.actor) return;
        if (!flagsOf(target.actor).length) return ui.notifications.warn(t("Errors.NotDrugged", { name: target.name }));
        await payDestiny(actor);
        await stampUse(actor, "Bad Trip", "session");
        await mark(target.actor, { key: "talent-drug-bad-trip", name: "Bad Trip", img: "icons/svg/daze.svg", changes: skillChanges(target.actor, "despair", 1), life: { once: true } });
        return postLines([t("Done.BadTrip", { name: actor.name, foe: target.name })], { speaker: speakerOf(actor), icon: "fa-solid fa-face-dizzy" });
      }
      case "po-delayed": {
        const waiting = this._delayed(actor);
        const picked = await askChoices({ title: "Delayed Dose", choices: waiting.map((effect, index) => ({ value: effect.id, label: effect.name, checked: !index })), one: true });
        const effect = actor.effects.get(picked?.values[0]);
        if (!effect) return;
        const { victimUuid, outcome } = effect.flags.starwarsffg.delayed;
        const victim = await fromUuid(victimUuid);
        if (!victim) return;
        await payDestiny(actor);
        await effect.delete();
        return CheckOutcome.extend(outcome.checkId, () => this.land(victim, outcome));
      }
    }
  }

  /** The Apply button on Blooded (Improved)'s check: every poison and drug's side effect is over. */
  static async applyCheck(actor, success) {
    if (!success) return [];
    const ids = flagsOf(actor).filter(({ flags }) => ["poison", "after"].includes(flags.substance.kind)).map(({ effect }) => effect.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids, { ffgCured: true });
    return [t("Done.Cured", { name: actor.name })];
  }

  /** Options in the roll dialog's Talents panel. */
  static options({ app, actor, item, skill, add }) {
    if (!this.enabled || !actor) return;
    const drugs = this.drugged(actor);
    const talents = TalentAutomation.enabled;
    const force = (dialog) => nat(dialog?.dicePool?.force) > 0;
    const label = (key, data) => t(`Option.${key}`, data);
    const supplied = (name) => talents && drugs.some(({ flags }) => talentRanks(fromUuidSync(flags.substance.by ?? "", { strict: false }), name) > 0);
    if (supplied("Spice of Life")) add({ key: "po-spice", talent: "Spice of Life", label: label("Spice"), strain: 2, period: "round", apply: (pool) => (pool.success += 1) });
    if (supplied("Spice of Life (Improved)")) add({ key: "po-spiceImproved", talent: "Spice of Life (Improved)", label: label("SpiceImproved"), strain: 2, period: "session", apply: (pool) => { pool.upgradeDifficulty(1); pool.triumph += 1; } });
    if (talents && talentRanks(actor, "Neutralizer") > 0) {
      const targets = [...(game.user.targets ?? [])];
      if (targets.some((token) => this.poisoned(token.actor)) || normalize(skill).startsWith("medicine")) add({ key: "po-neutralizer", talent: "Neutralizer", label: label("Neutralizer"), strain: 3, period: "encounter", apply: (pool) => (pool.triumph += 1) });
    }
    const characteristic = actor.system?.skills?.[skill]?.characteristic;
    if (this.carries(actor, "focus") && ["Intellect", "Cunning"].includes(characteristic)) add({ key: "po-focus", talent: "Nannarium Root", label: label("Focus"), strain: 2, apply: (pool) => pool.upgrade(1) });
    const pips = marker(actor, "talent-drug-frangawl-force-powder");
    if (pips) add({ key: "po-frangawl", talent: "Frangawl Force Powder", label: label("DarkPips"), quiet: true, visible: force, consumeMarker: "talent-drug-frangawl-force-powder", apply: (pool) => (pool.dark = nat(pool.dark) + nat(pips.flags.starwarsffg.darkPips)) });
    if (this.carries(actor, "forceDie")) add({ key: "po-yaladai", talent: "Yaladai Spice", label: label("ForceDie"), quiet: true, visible: force, apply: (pool) => (pool.force += 1) });
    const numbed = nat(this.carries(actor, "numbed"));
    if (numbed) add({ key: "po-numbed", talent: "Karrak Spice", label: label("Numbed", { count: numbed }), quiet: true, apply: (pool) => (pool.remsetback = nat(pool.remsetback) + numbed) });
    const fists = this.carries(actor, "fists");
    if (fists && item?.type === "weapon" && normalize(skill) === "brawl") add({ key: "po-fists", talent: "Draught of Fire", label: label("Fists", { quality: `${fists.quality} ${fists.rank}` }), quiet: true, quality: fists.quality, qualityRank: fists.rank, apply: () => {} });
  }

  /** Around any check (helpers/talent-combat.js). */
  static situation(actor, weapon, kind, targets, skill, out) {
    if (!this.enabled) return;
    const key = normalize(skill);
    for (const target of targets) {
      const weak = flagsOf(target.actor).find(({ flags }) => (flags.socialWeak ?? []).includes(key));
      if (!weak) continue;
      out.upgrade += 1;
      out.lines.push(t("Line.Weak", { name: target.name, item: weak.flags.substance.name }));
      break;
    }
    const steady = nat(this.carries(actor, "farShot"));
    if (steady && kind === "ranged" && targets.length === 1 && RangeBands.enabled) {
      const own = tokenOf(actor);
      const band = own ? RangeBands.measure(own, targets[0])?.band : null;
      if (["long", "extreme"].includes(band)) {
        out.reduceDifficulty = nat(out.reduceDifficulty) + steady;
        out.lines.push(t("Line.FarShot"));
      }
    }
  }

  /* -------------------------------------------- */
  /*  Registration                                */
  /* -------------------------------------------- */

  /** Set an injury aside on an actor somebody else owns. */
  static async _asOwner(actor, { ignore }) {
    const updates = ignore.map((id) => ({ _id: id, "flags.starwarsffg.critSuppressed": true, "flags.starwarsffg.forceIgnored": true }));
    if (actor.isOwner) return actor.updateEmbeddedDocuments("Item", updates);
    return game.users.activeGM?.query("starwarsffg.substanceCrits", { actorUuid: actor.uuid, ids: ignore }, { timeout: 10000 });
  }

  static register() {
    CheckOutcome.define("poison", async ({ actorUuid, poison }, ctx) => {
      const actor = await fromUuid(actorUuid);
      if (actor) await this._onRolled(actor, poison, ctx);
    });
    CONFIG.queries["starwarsffg.substanceCrits"] = async ({ actorUuid, ids } = {}) => {
      const actor = await fromUuid(actorUuid);
      if (!game.user.isGM || !actor) return false;
      const own = (ids ?? []).filter((id) => actor.items.get(id)?.type === "criticalinjury");
      if (own.length) await this._asOwner(actor, { ignore: own });
      return true;
    };
    const handled = new Map();
    Hooks.on("updateCombat", async (combat) => {
      if (!this.enabled || !game.users.activeGM?.isSelf || !combat?.started) return;
      const actor = currentCombatant(combat)?.actor;
      if (!actor || !flagsOf(actor).length) return;
      const key = turnKey(combat);
      if (handled.get(actor.uuid) === key) return;
      handled.set(actor.uuid, key);
      try {
        await this.tick(actor);
      } catch (err) {
        console.warn("Star Wars FFG | Poison and drug turn effects failed", err);
      }
    });
    Hooks.on("deleteActiveEffect", (effect, options) => {
      const flags = effect.flags?.starwarsffg;
      if (!this.enabled || !flags?.substanceAfter || options?.ffgCured || options?.ffgOutcomeUndo || !(effect.parent instanceof Actor) || !game.users.activeGM?.isSelf) return;
      this._woreOff(effect).catch((err) => console.warn("Star Wars FFG | A drug's after-effects failed", err));
    });
  }
}
