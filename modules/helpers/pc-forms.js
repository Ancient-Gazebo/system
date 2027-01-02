/**
 * The characters' unique abilities that stay on for a while, or that work at the start of a turn or a
 * session (under the Talent Automation toggle; the rest are in helpers/pc-abilities.js). All are ability
 * ITEMS looked up by name (helpers/unique-abilities.js) and run from the Character Pilot's Talent Actions.
 *
 * Where the table already has a modifier for one (the "Cybernetic Face (Name)" abilities, "Ancients (Small /
 * Large / Rooted Modifier)", "Crippling Sickness (Setback Modifier)"), the Pilot switches THAT ability on and
 * off (`system.active`, the sheet's own toggle) and adds nothing beside it, so nothing counts twice and a
 * switch made on the sheet is seen here. Only without one does a marker carry the numbers.
 *
 *   Cybernetic Face            maneuver: put on one of the faces (as many as Knowledge (Society) ranks), or none
 *   Strength of the Ancients   maneuver: silhouette 0 or 2 or back to normal; a Destiny Point: rooted, with
 *                              either form; the large form pays 1 strain per maneuver
 *   Blood Drain                charges, kept in the ability's name "(4/6)", six at most, each body once; 3 make the drug: until the end of the
 *                              encounter +1 Brawn and Agility, soak + Resilience ranks, the second maneuver 1
 *                              strain less; charges gained meanwhile heal instead
 *   Crippling Sickness         one move per round (not under the drug); a session without the drug: 2 strain and the
 *                              setback ability on until it is taken. Only from its button on the new session's card
 *                              or the Pilot: the player may not have been there
 *   Just To Take The Edge Off  1 strain back and a boost on the next check with every drug (stimpacks too)
 *   Nature's Bounty            each session, from the same card or the Pilot: three fruits; the ones left over become neurotoxins, up to Cunning
 *   Antique Overdrive Emitter  maneuver per Antique, one benefit each; 2 strain at the start of the user's turns
 *   Celestial Heritage         a Destiny Point, once per session: an aura for the encounter; allies starting their
 *                              turn within short range choose 2 wounds or 3 strain back
 *   Vehicle Uplink             maneuver: Piloting (Planetary) with Intellect while jacked in
 *   Additional Arms            the second maneuver 1 strain less per arm ("x2" in the name is two), down to nothing
 */
import DestinySession from "./destiny-session.js";
import TalentAutomation from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import IonRules from "./ion.js";
import { hasAbility } from "./unique-abilities.js";
import { askChoices, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { charOf, mark, rankOf, recover, skillChanges, skillKeyOf } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { STATUS, findStatusEffect, strainTrack } from "./status-effects.js";
import { activeCombat, atTurnStart, currentCombatant, turnKey } from "./combat-turns.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { escapeHTML } from "./html.js";
import TalentUpgrades from "./talent-upgrades.js";

const { DialogV2 } = foundry.applications.api;

export const ABILITY = Object.freeze({
  face: ["Cybernetic Face"],
  ancients: ["Strength of the Ancients"],
  ponderous: ["Ponderous"],
  blood: ["Blood Drain"],
  sickness: ["Crippling Sickness"],
  edge: ["Just To Take The Edge Off..."],
  bounty: ["Nature's Bounty"],
  emitter: ["Antique Overdrive Emitter"],
  aura: ["Celestial Heritage"],
  uplink: ["Vehicle Uplink"],
});

/** "Additional Arm", "Additional Arms x2": how many there are is in the name. */
const ARMS = /^\s*additional\s+arms?\s*(?:\(?\s*[x\u00d7]\s*(\d+)\s*\)?)?\s*$/i;

/** Markers' tool keys. */
export const FMARK = Object.freeze({
  form: "talent-ua-form",
  rooted: "talent-ua-rooted",
  bloodDrug: "talent-ua-blood-drug",
  missedDrug: "talent-ua-missed-drug",
  emitterOn: "talent-ua-emitter-on",
  emitter: "talent-ua-emitter",
  emitterMinion: "talent-ua-emitter-minion",
  aura: "talent-ua-aura",
  uplink: "talent-ua-uplink",
  firstTurn: "talent-ua-first-turn",
});

const FACE = /^\s*cybernetic face\s*\(([^)]*)\)/i;
const COMPANION = { small: /^\s*ancients\s*\(small/i, large: /^\s*ancients\s*\(large/i, rooted: /^\s*ancients\s*\(rooted/i, setback: /^\s*crippling sickness\s*\(setback/i };
const CHARGES = /\((\d+)\s*\/\s*(\d+)\)\s*$/;
const MAX_CHARGES = 6;
const DRUG_CHARGES = 3;
const DRAINED = { minion: 1, rival: 2, nemesis: 3, character: 3 };
const FRUITS = 3;
const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
const HANDLED = ["face", "ancients", "root", "drain", "synth", "edge", "bounty", "missed", "emitter", "emitterOff", "aura", "uplink"];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.UniqueAbilities.${key}`, data) : game.i18n.localize(`SWFFG.UniqueAbilities.${key}`));
const add = (key, value) => ({ key, type: AE_TYPES.ADD, value: String(value) });
const sessionId = () => DestinySession.state().session ?? "first";
const companion = (actor, which) => (actor?.items ?? []).find((item) => item.type === "ability" && COMPANION[which].test(item.name)) ?? null;
const roundKey = () => {
  const combat = activeCombat();
  return combat ? `${combat.id}:${combat.round}` : null;
};

/** What +1 / -1 Brawn moves with it, as the system's own Brawn modifiers do. */
const brawn = (value) => ["system.characteristics.Brawn.value", "system.stats.wounds.max", "system.stats.encumbrance.max", "system.stats.soak.value"].map((key) => add(key, value));

/** Whether an actor is past a threshold. */
export function incapacitated(actor) {
  const stats = actor?.system?.stats ?? {};
  return ["wounds", "strain"].some((track) => Number(stats[track]?.max) > 0 && Number(stats[track]?.value) > Number(stats[track].max));
}

export default class PcForms {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /* -------------------------------------------- */
  /*  State                                       */
  /* -------------------------------------------- */

  static faces(actor) {
    return (actor?.items ?? []).filter((item) => item.type === "ability" && FACE.test(item.name));
  }

  /** The face worn, or null. */
  static wornFace(actor) {
    return this.faces(actor).find((item) => item.system?.active === true) ?? null;
  }

  /** @returns {?("small"|"large")} the Ancients form taken */
  static form(actor) {
    for (const which of ["small", "large"]) {
      const item = companion(actor, which);
      if (item ? item.system?.active === true : marker(actor, FMARK.form)?.flags?.starwarsffg?.form === which) return which;
    }
    return null;
  }

  static rooted(actor) {
    return this.enabled && (!!marker(actor, FMARK.rooted) || companion(actor, "rooted")?.system?.active === true);
  }

  static drugged(actor) {
    return this.enabled && !!marker(actor, FMARK.bloodDrug);
  }

  static bloodItem(actor) {
    return (actor?.items ?? []).find((item) => item.type === "ability" && /^\s*blood drain\b/i.test(item.name)) ?? null;
  }

  /** Blood Drain's charges, as its name states them. */
  static charges(actor) {
    const match = String(this.bloodItem(actor)?.name ?? "").match(CHARGES);
    return match ? Math.clamp(Number(match[1]), 0, MAX_CHARGES) : 0;
  }

  static async _setCharges(actor, count) {
    const item = this.bloodItem(actor);
    if (item) await item.update({ name: `${String(item.name).replace(CHARGES, "").trim()} (${Math.clamp(count, 0, MAX_CHARGES)}/${MAX_CHARGES})` });
  }

  static async _toggle(item, active) {
    if (item && item.system?.active !== active) await item.update({ "system.active": active });
  }

  /* -------------------------------------------- */
  /*  The Pilot's turn                            */
  /* -------------------------------------------- */

  /** Whether a move maneuver may be taken: Ponderous and Crippling Sickness allow one, roots none. */
  static async mayMove(actor) {
    if (!this.enabled || !activeCombat()) return true;
    let text = null;
    if (this.rooted(actor)) text = t("Errors.Rooted", { name: actor.name });
    else {
      const slowed = hasAbility(actor, ...ABILITY.ponderous) && this.form(actor) !== "small" ? "Ponderous" : hasAbility(actor, ...ABILITY.sickness) && !this.drugged(actor) ? "Crippling Sickness" : null;
      const moves = actor.flags?.starwarsffg?.uaMoves;
      if (slowed && moves?.round === roundKey() && Number(moves.count) >= 1) text = t("Errors.OneMove", { name: actor.name, ability: slowed });
    }
    if (!text) return true;
    if (!game.user.isGM) {
      ui.notifications.warn(text);
      return false;
    }
    return (await DialogV2.confirm({ window: { title: actor.name }, content: `<p>${escapeHTML(text)} ${escapeHTML(t("Anyway"))}</p>`, rejectClose: false })) === true;
  }

  static async recordMove(actor) {
    const round = roundKey();
    if (!this.enabled || !round || !actor?.isOwner || !hasAbility(actor, ...ABILITY.ponderous, ...ABILITY.sickness)) return;
    const moves = actor.flags?.starwarsffg?.uaMoves;
    await actor.update({ "flags.starwarsffg.uaMoves": { round, count: moves?.round === round ? (Number(moves.count) || 0) + 1 : 1 } });
  }

  /** Any maneuver spent on the Pilot: the large Ancients form costs 1 strain. */
  static async onManeuver(actor) {
    if (!this.enabled || !hasAbility(actor, ...ABILITY.ancients) || this.form(actor) !== "large") return;
    await chargeStrain(actor, 1);
    await postLines([t("Done.LargeStrain", { name: actor.name })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-tree" });
  }

  /** What the second maneuver costs: 1 less per Additional Arm, under the blood drug, and under Ebb / Flow's Wax (which leaves at least 1). */
  static extraManeuverStrain(actor, base) {
    const waxing = (actor?.effects ?? []).some((effect) => !effect.disabled && !effect.isSuppressed && effect.flags?.starwarsffg?.cheapManeuver);
    const cost = waxing ? Math.max(1, base - 1) : base;
    const less = (this.drugged(actor) ? 1 : 0) + this.additionalArms(actor);
    return Math.max(0, cost - less);
  }

  /** How many Additional Arms the character has; each takes a strain off its second maneuver. */
  static additionalArms(actor) {
    if (!this.enabled) return 0;
    return (actor?.items ?? []).reduce((sum, item) => {
      const arms = item.type === "ability" ? String(item.name).match(ARMS) : null;
      return arms ? sum + (Number(arms[1]) || 1) : sum;
    }, 0);
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static handles(key) {
    return HANDLED.includes(String(key ?? "").replace(/^ua-/, ""));
  }

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const has = (which) => hasAbility(actor, ...ABILITY[which]);
    const entry = (key, talent, label, icon, extra = {}) => out.push({ key: `ua-${key}`, talent, label, icon, tooltip: t(`Pilot.${key}`), ...extra });
    if (has("face")) {
      const face = this.wornFace(actor);
      entry("face", "Cybernetic Face", t("Label.Face", { face: face ? face.name.match(FACE)[1] : t("NoFace") }), "fa-solid fa-masks-theater", { active: !!face, maneuver: true });
    }
    if (has("ancients")) {
      const form = this.form(actor);
      entry("ancients", "Strength of the Ancients", t("Label.Ancients", { form: t(`Form.${form ?? "normal"}`) }), "fa-solid fa-tree", { active: !!form, maneuver: true });
      const rooted = this.rooted(actor);
      entry("root", "Strength of the Ancients (Rooted)", t(rooted ? "Label.Uproot" : "Label.Root"), "fa-solid fa-seedling", { active: rooted });
    }
    if (has("blood")) {
      const drugged = this.drugged(actor);
      entry("drain", "Blood Drain", t("Label.Drain", { count: this.charges(actor), max: MAX_CHARGES }), "fa-solid fa-droplet", { action: true });
      entry("synth", "Blood Drug", t("Label.Synth"), "fa-solid fa-vial", { active: drugged });
      if (has("sickness") && !drugged) {
        const missed = this.missedDrug(actor);
        entry("missed", "Crippling Sickness", t(missed ? "Label.MissedOff" : "Label.Missed"), "fa-solid fa-face-dizzy", { active: missed });
      }
    }
    if (has("edge")) entry("edge", "Just To Take The Edge Off...", t("Label.Edge"), "fa-solid fa-pills");
    if (has("bounty")) entry("bounty", "Nature's Bounty", "Nature's Bounty", "fa-solid fa-apple-whole", { used: actor.flags?.starwarsffg?.naturesBounty === sessionId() });
    if (has("emitter")) {
      const on = !!marker(actor, FMARK.emitterOn);
      entry("emitter", "Antique Overdrive Emitter", t("Label.Emitter"), "fa-solid fa-tower-broadcast", { active: on, maneuver: true });
      if (on) entry("emitterOff", "Antique Overdrive Emitter (Off)", t("Label.EmitterOff"), "fa-solid fa-power-off");
    }
    if (has("aura")) entry("aura", "Celestial Heritage", "Celestial Heritage", "fa-solid fa-sun", { active: !!marker(actor, FMARK.aura), used: TalentUses.enabled && TalentUses.used(actor, slug("Celestial Heritage"), "session") });
    if (has("uplink")) {
      const on = !!marker(actor, FMARK.uplink);
      entry("uplink", "Vehicle Uplink", t(on ? "Label.UplinkOff" : "Label.Uplink"), "fa-solid fa-plug", { active: on, maneuver: true });
    }
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    if (!actor?.isOwner || !this.enabled) return;
    const spendManeuver = pilot.spendManeuver ?? (async () => true);
    const say = (lines, icon) => postLines([].concat(lines), { speaker: ChatMessage.getSpeaker({ actor }), icon });
    switch (String(fullKey).replace(/^ua-/, "")) {
      case "face":
        return this._pickFace(actor, spendManeuver, say);
      case "ancients": {
        const now = this.form(actor) ?? "normal";
        const pick = await DialogV2.wait({
          window: { title: "Strength of the Ancients", icon: "fa-solid fa-tree" },
          classes: ["dialog", "starwarsffg"],
          content: `<p>${escapeHTML(t("Ask.Form", { form: t(`Form.${now}`) }))}</p>`,
          buttons: ["normal", "small", "large"].filter((form) => form !== now).map((form, index) => ({ action: form, label: t(`Form.${form}`), default: index === 0 })),
          rejectClose: false,
        });
        if (!["normal", "small", "large"].includes(pick)) return;
        if (!(await spendManeuver())) return;
        await this.setForm(actor, pick === "normal" ? null : pick);
        return say(t(`Done.Form.${pick}`, { name: actor.name }), "fa-solid fa-tree");
      }
      case "root": {
        if (this.rooted(actor)) {
          await this.setRooted(actor, false);
          return say(t("Done.Uprooted", { name: actor.name }), "fa-solid fa-seedling");
        }
        const paid = await payDestiny(actor);
        await this.setRooted(actor, true);
        return say([t("Done.Rooted", { name: actor.name }), DestinySession.spentText(paid.side, paid.pool)], "fa-solid fa-seedling");
      }
      case "drain": {
        const targets = targetsOf(actor);
        if (targets.length !== 1) return ui.notifications.warn(t("Errors.OneTarget"));
        const line = await this.drain(actor, targets[0].actor, targets[0].name, { ask: true });
        if (!line) return;
        await pilot.spendAction?.();
        return say(line, "fa-solid fa-droplet");
      }
      case "synth": {
        if (this.drugged(actor)) return ui.notifications.warn(t("Errors.Drugged", { name: actor.name }));
        const charges = this.charges(actor);
        if (charges < DRUG_CHARGES) return ui.notifications.warn(t("Errors.FewCharges", { count: charges, need: DRUG_CHARGES }));
        await this._setCharges(actor, charges - DRUG_CHARGES);
        const resilience = rankOf(actor, "Resilience");
        await mark(actor, {
          key: FMARK.bloodDrug,
          name: t("Marker.BloodDrug"),
          img: "icons/consumables/potions/bottle-round-corked-red.webp",
          // "reduce any damage you take" works like soak here (ruling)
          changes: [...brawn(1), add("system.characteristics.Agility.value", 1), ...(resilience ? [add("system.stats.soak.value", resilience)] : [])],
          life: { encounter: true },
        });
        await actor.update({ "flags.starwarsffg.bloodDrug": { session: sessionId() } });
        await this._clearMissed(actor);
        return say([t("Done.Synth", { name: actor.name, soak: resilience, count: charges - DRUG_CHARGES }), ...(await this.tookDrug(actor, { silent: true }))], "fa-solid fa-vial");
      }
      case "edge":
        await this.tookDrug(actor);
        return;
      case "bounty":
        return (await this._mayBounty(actor)) ? say(await this._bounty(actor), "fa-solid fa-apple-whole") : undefined;
      case "missed":
        if (!this.missedDrug(actor)) return say(await this._missDrug(actor), "fa-solid fa-face-dizzy");
        await this._clearMissed(actor);
        return say(t("Done.MissedOff", { name: actor.name }), "fa-solid fa-face-dizzy");
      case "emitter":
        return this._emitter(actor, spendManeuver, say);
      case "emitterOff":
        await this._emitterOff(actor);
        return say(t("Done.EmitterOff", { name: actor.name }), "fa-solid fa-power-off");
      case "aura": {
        if (!(await mayUse(actor, "Celestial Heritage", "session"))) return;
        const paid = await payDestiny(actor);
        await mark(actor, { key: FMARK.aura, name: t("Marker.Aura"), img: "icons/magic/light/explosion-star-glow-yellow.webp", life: { encounter: true } });
        await stampUse(actor, "Celestial Heritage", "session");
        return say([t("Done.Aura", { name: actor.name }), DestinySession.spentText(paid.side, paid.pool)], "fa-solid fa-sun");
      }
      case "uplink": {
        const on = !!marker(actor, FMARK.uplink);
        const piloting = skillKeyOf(actor, "Piloting: Planetary") ?? skillKeyOf(actor, "Piloting-Planetary");
        if (!piloting) return ui.notifications.warn(game.i18n.format("SWFFG.TalentActions.Errors.NoSkill", { skill: "Piloting: Planetary" }));
        if (!(await spendManeuver())) return;
        if (on) await applyToTargetActor(actor, { type: "remove-marker", key: FMARK.uplink });
        else await mark(actor, { key: FMARK.uplink, name: "Vehicle Uplink", img: "icons/svg/circle.svg", changes: [{ key: `system.skills.${piloting}.characteristic`, type: AE_TYPES.OVERRIDE, value: "Intellect" }] });
        return say(t(on ? "Done.UplinkOff" : "Done.Uplink", { name: actor.name }), "fa-solid fa-plug");
      }
    }
  }

  /* -------------------------------------------- */
  /*  Faces                                       */
  /* -------------------------------------------- */

  static async _pickFace(actor, spendManeuver, say) {
    const faces = this.faces(actor);
    const worn = this.wornFace(actor);
    const limit = rankOf(actor, "Knowledge (Society)") || rankOf(actor, "Knowledge-Society");
    const name = (item) => item.name.match(FACE)[1];
    const skills = (item) => Object.values(item.system?.attributes ?? {}).map((attr) => game.i18n.localize(actor.system.skills?.[attr?.mod]?.label ?? attr?.mod ?? "")).filter(Boolean).join(", ");
    const options = [
      `<option value="" ${worn ? "" : "selected"}>${escapeHTML(t("NoFace"))}</option>`,
      ...faces.map((item) => `<option value="${item.id}" ${item === worn ? "selected" : ""}>${escapeHTML(name(item))} (${escapeHTML(skills(item))})</option>`),
      ...(faces.length < limit ? [`<option value="new">${escapeHTML(t("NewFace"))}</option>`] : []),
    ].join("");
    const pick = await DialogV2.prompt({
      window: { title: "Cybernetic Face", icon: "fa-solid fa-masks-theater" },
      classes: ["dialog", "starwarsffg"],
      content: `<p class="notes">${escapeHTML(t("Ask.Face", { count: faces.length, max: limit }))}</p><div class="form-group"><label>${escapeHTML(t("Face"))}</label><select name="face">${options}</select></div>`,
      ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.face.value },
      rejectClose: false,
    });
    if (pick === null || pick === undefined) return;
    if (pick === "new") return this._newFace(actor, say);
    if (pick === (worn?.id ?? "")) return;
    if (!(await spendManeuver())) return;
    // the old face off first, so no moment has two
    for (const item of faces) if (item.id !== pick) await this._toggle(item, false);
    const face = faces.find((item) => item.id === pick);
    await this._toggle(face, true);
    return say(face ? t("Done.Face", { name: actor.name, face: name(face), skills: skills(face) }) : t("Done.NoFace", { name: actor.name }), "fa-solid fa-masks-theater");
  }

  static async _newFace(actor, say) {
    const list = Object.entries(actor.system?.skills ?? {})
      .map(([key, skill]) => [key, game.i18n.localize(skill?.label ?? key)])
      .sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang))
      .map(([key, label]) => `<option value="${escapeHTML(key)}">${escapeHTML(label)}</option>`)
      .join("");
    const row = (index) => `<div class="form-group"><label>${escapeHTML(t("FaceSkill", { index }))}</label><select name="skill${index}">${list}</select></div>`;
    const made = await DialogV2.prompt({
      window: { title: t("NewFace"), icon: "fa-solid fa-masks-theater" },
      classes: ["dialog", "starwarsffg"],
      content: `<div class="form-group"><label>${escapeHTML(t("FaceName"))}</label><input type="text" name="name" maxlength="80" autofocus /></div>${row(1)}${row(2)}${row(3)}`,
      ok: { label: t("Create"), callback: (_event, button) => ({ name: button.form.elements.name.value.replace(/[()]/g, "").trim(), skills: [1, 2, 3].map((index) => button.form.elements[`skill${index}`].value) }) },
      rejectClose: false,
    });
    if (!made) return;
    if (!made.name || new Set(made.skills).size < 3) return ui.notifications.warn(t("Errors.FaceSkills"));
    const stamp = Date.now();
    const labels = made.skills.map((key) => game.i18n.localize(actor.system.skills[key]?.label ?? key)).join(", ");
    await actor.createEmbeddedDocuments("Item", [
      {
        name: `Cybernetic Face (${made.name})`,
        type: "ability",
        img: "icons/svg/mystery-man.svg",
        system: {
          description: `<p>${escapeHTML(t("FaceDescription", { skills: labels }))}</p>`,
          active: false,
          attributes: Object.fromEntries(made.skills.map((key, index) => [`attr${stamp + index}`, { modtype: "Skill Add Upgrade", mod: key, value: 2 }])),
        },
      },
    ]);
    return say(t("Done.NewFace", { name: actor.name, face: made.name, skills: labels }), "fa-solid fa-masks-theater");
  }

  /* -------------------------------------------- */
  /*  Strength of the Ancients                    */
  /* -------------------------------------------- */

  static async setForm(actor, form) {
    const old = marker(actor, FMARK.form);
    // the silhouette typed on the sheet before the change, put back with the normal form
    const before = old ? old.flags.starwarsffg.silhouette ?? null : actor.flags?.starwarsffg?.silhouette ?? null;
    for (const which of ["small", "large"]) if (which !== form) await this._toggle(companion(actor, which), false);
    if (!form) {
      await applyToTargetActor(actor, { type: "remove-marker", key: FMARK.form });
      return actor.update({ "flags.starwarsffg.silhouette": before });
    }
    const item = companion(actor, form);
    await this._toggle(item, true);
    const changes = item ? [] : form === "small" ? [...brawn(-1), add("system.characteristics.Agility.value", 1)] : brawn(1);
    await mark(actor, { key: FMARK.form, name: t(`Marker.Form.${form}`), img: "icons/magic/nature/tree-spirit-green.webp", changes, flags: { form, silhouette: before } });
    await actor.update({ "flags.starwarsffg.silhouette": form === "small" ? 0 : 2 });
  }

  static async setRooted(actor, on) {
    const item = companion(actor, "rooted");
    await this._toggle(item, on);
    if (!on) {
      const held = marker(actor, FMARK.rooted)?.flags?.starwarsffg?.heldBefore;
      await applyToTargetActor(actor, { type: "remove-marker", key: FMARK.rooted });
      if (!held) await applyToTargetActor(actor, { type: "remove-status", statusId: STATUS.immobilized });
      return;
    }
    const heldBefore = !!findStatusEffect(actor, STATUS.immobilized);
    await mark(actor, { key: FMARK.rooted, name: t("Marker.Rooted"), img: "icons/magic/nature/root-vine-entangled-humanoid.webp", changes: item ? [] : [add("system.stats.soak.value", 1)], flags: { heldBefore } });
    if (!heldBefore) await mark(actor, { statusId: STATUS.immobilized });
  }

  /* -------------------------------------------- */
  /*  Blood Drain, drugs                          */
  /* -------------------------------------------- */

  /**
   * Drain an incapacitated enemy: charges, or wounds back while the drug works.
   * @returns {Promise<?string>} the line to post, null when nothing was drained
   */
  static async drain(actor, foe, name, { ask = false } = {}) {
    if (!foe || !DRAINED[foe.type]) return void ui.notifications.warn(t("Errors.OneTarget")) ?? null;
    if (TalentAutomation.isDroid(foe) || IonRules.isAntique(foe)) return void ui.notifications.warn(t("Errors.NoBlood", { name })) ?? null;
    if (ask && !incapacitated(foe) && !this._minionDown(foe)) return void ui.notifications.warn(t("Errors.NotDown", { name })) ?? null;
    const gained = DRAINED[foe.type];
    if (!this.drugged(actor) && this.charges(actor) >= MAX_CHARGES) return void ui.notifications.warn(t("Errors.Full", { name: actor.name, max: MAX_CHARGES })) ?? null;
    // a body is drained once; a minion group once for each one lost
    const session = sessionId();
    const record = actor.flags?.starwarsffg?.drained;
    const bodies = record?.session === session ? record.bodies ?? [] : [];
    const lost = foe.type === "minion" ? Math.max(1, (Number(foe.system?.quantity?.max) || 1) - Math.max(0, Number(foe.system?.quantity?.value) || 0)) : 1;
    if (bodies.filter((uuid) => uuid === foe.uuid).length >= lost) {
      const text = t("Errors.Drained", { name });
      if (!game.user.isGM) return void ui.notifications.warn(text) ?? null;
      if ((await DialogV2.confirm({ window: { title: "Blood Drain" }, content: `<p>${escapeHTML(text)} ${escapeHTML(t("Anyway"))}</p>`, rejectClose: false })) !== true) return null;
    }
    await actor.update({ "flags.starwarsffg.drained": { session, bodies: [...bodies, foe.uuid].slice(-60) } });
    if (this.drugged(actor)) {
      const healed = await recover(actor, "wounds", gained);
      return t("Done.DrainHeal", { name: actor.name, target: name, count: healed });
    }
    const before = this.charges(actor);
    const after = Math.min(MAX_CHARGES, before + gained);
    await this._setCharges(actor, after);
    return t("Done.Drain", { name: actor.name, target: name, gained: after - before, count: after, max: MAX_CHARGES });
  }

  /** Whether a minion group has lost anyone. */
  static _minionDown(actor) {
    return actor?.type === "minion" && Number(actor.system?.quantity?.value) < Number(actor.system?.quantity?.max);
  }

  /** Just To Take The Edge Off: called for every drug (the Pilot's button, a stimpack, the blood drug). @returns {Promise<string[]>} */
  static async tookDrug(actor, { silent = false } = {}) {
    if (!this.enabled || !actor?.isOwner || !hasAbility(actor, ...ABILITY.edge)) return [];
    const count = await recover(actor, "strain", 1);
    await applyToTargetActor(actor, { type: "next-check", kind: "boost", amount: 1 });
    const lines = [t("Done.Edge", { name: actor.name, count })];
    if (!silent) await postLines(lines, { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-pills" });
    return lines;
  }

  /* -------------------------------------------- */
  /*  Nature's Bounty                             */
  /* -------------------------------------------- */

  /** The fruits left turn into neurotoxins and three new ones grow. @returns {Promise<string[]>} */
  static async _bounty(actor) {
    const flagged = (kind) => actor.items.find((item) => item.type === "gear" && item.flags?.starwarsffg?.naturesBounty === kind);
    // the table's own items first ("StimStim Fruit", her neurotoxins), so none is made twice
    const fruit = flagged("fruit") ?? actor.items.find((item) => item.type === "gear" && /fruit/i.test(item.name) && Number(item.flags?.starwarsffg?.config?.medicalType) === 1);
    const toxin = flagged("toxin") ?? actor.items.find((item) => item.type === "gear" && /^\s*synthetic standard neurotoxin\s*$/i.test(item.name));
    const quantity = (item) => Math.max(0, Math.trunc(Number(item?.system?.quantity?.value)) || 0);
    const lines = [];
    // fruits from the session before: not the ones picked today when a GM runs it twice
    const left = actor.flags?.starwarsffg?.naturesBounty === sessionId() ? 0 : quantity(fruit);
    const most = charOf(actor, "Cunning");
    const turned = Math.min(left, Math.max(0, most - quantity(toxin)));
    if (turned > 0) {
      if (toxin) await toxin.update({ "system.quantity.value": quantity(toxin) + turned, "flags.starwarsffg.naturesBounty": "toxin" });
      else await actor.createEmbeddedDocuments("Item", [await this._gear("Synthetic Standard Neurotoxin", { quantity: turned, kind: "toxin" })]);
    }
    if (left > 0) lines.push(t("Done.Rotten", { name: actor.name, count: turned, left }));
    if (fruit) await fruit.update({ "system.quantity.value": FRUITS, "flags.starwarsffg.naturesBounty": "fruit" });
    else await actor.createEmbeddedDocuments("Item", [await this._gear("StimStim Fruit", { quantity: FRUITS, kind: "fruit", medical: true })]);
    await actor.update({ "flags.starwarsffg.naturesBounty": sessionId() });
    lines.push(t("Done.Bounty", { name: actor.name, count: FRUITS }));
    return lines;
  }

  /** Gear by name from the Items directory, else a plain one. */
  static async _gear(name, { quantity, kind, medical = false }) {
    const source = game.items.find((item) => item.type === "gear" && item.name.trim().toLowerCase() === name.toLowerCase());
    const data = source ? source.toObject() : { name, type: "gear", system: { description: `<p>${escapeHTML(t(medical ? "FruitDescription" : "ToxinDescription"))}</p>` } };
    delete data._id;
    foundry.utils.setProperty(data, "system.quantity.value", quantity);
    foundry.utils.setProperty(data, "system.equippable.carried", true);
    foundry.utils.setProperty(data, "flags.starwarsffg.naturesBounty", kind);
    if (medical) foundry.utils.setProperty(data, "flags.starwarsffg.config.medicalType", "1");
    return data;
  }

  /* -------------------------------------------- */
  /*  Antique Overdrive Emitter                   */
  /* -------------------------------------------- */

  /** Every actor that carries this emitter's marker: the scene's tokens, then the directory. */
  static _emitted(actor) {
    const out = new Map();
    const mine = (other) => marker(other, FMARK.emitter)?.flags?.starwarsffg?.emitter === actor.uuid;
    for (const token of canvas?.tokens?.placeables ?? []) if (token.actor && mine(token.actor)) out.set(token.actor.uuid, token.actor);
    for (const other of game.actors) if (mine(other)) out.set(other.uuid, other);
    return [...out.values()];
  }

  static async _emitter(actor, spendManeuver, say) {
    const own = tokenOf(actor);
    // "any Antiques under his command": allies wherever they stand on the scene
    const antiques = (canvas?.tokens?.placeables ?? []).filter(
      (token) => token.actor && token.actor.uuid !== actor.uuid && token.document.disposition === (own?.document.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY) && (game.user.isGM || !token.document.hidden) && (IonRules.isAntique(token.actor) || TalentAutomation.isDroid(token.actor))
    );
    if (!antiques.length) return ui.notifications.warn(t("Errors.NoAntique"));
    const targeted = new Set(targetsOf(actor).map((token) => token.document.uuid));
    const select = (name, label, options) => `<div class="form-group"><label>${escapeHTML(label)}</label><select name="${name}">${options}</select></div>`;
    const skills = Object.entries(actor.system?.skills ?? {})
      .map(([key, skill]) => [key, game.i18n.localize(skill?.label ?? key)])
      .sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang));
    const picked = await askChoices({
      title: "Antique Overdrive Emitter",
      hint: t("Ask.Emitter"),
      choices: antiques.map((token, index) => ({ value: token.document.uuid, label: token.name, checked: targeted.size ? targeted.has(token.document.uuid) : index === 0 })),
      max: 1,
      extra:
        select("benefit", t("Benefit"), ["characteristic", "rank", "maneuver", "strain", "patch"].map((key) => `<option value="${key}">${escapeHTML(t(`Emitter.${key}`))}</option>`).join("")) +
        select("characteristic", game.i18n.localize("SWFFG.TalentActions.Ask.Characteristic"), CHARACTERISTICS.map((key) => `<option value="${key}">${escapeHTML(game.i18n.localize(CONFIG.FFG.characteristics?.[key]?.label ?? key))}</option>`).join("")) +
        select("skill", game.i18n.localize("SWFFG.TalentActions.Ask.Skill"), skills.map(([key, label]) => `<option value="${escapeHTML(key)}">${escapeHTML(label)}</option>`).join("")),
    });
    const token = picked?.values?.length ? antiques.find((entry) => entry.document.uuid === picked.values[0]) : null;
    if (!token) return;
    const { benefit, characteristic, skill } = picked.form;
    if (!(await spendManeuver())) return;
    const target = token.actor;
    const minions = benefit === "rank" && target.type === "minion";
    let changes = [];
    let line = "";
    if (benefit === "characteristic") {
      changes = characteristic === "Brawn" ? brawn(1) : [add(`system.characteristics.${characteristic}.value`, 1), ...(characteristic === "Willpower" && target.type !== "minion" ? [add("system.stats.strain.max", 1)] : [])];
      line = t("Done.Emitter.characteristic", { target: token.name, characteristic: game.i18n.localize(CONFIG.FFG.characteristics?.[characteristic]?.label ?? characteristic) });
    } else if (minions) line = t("Done.Emitter.minion", { target: token.name });
    else if (benefit === "rank") {
      const key = skillKeyOf(target, skill) ?? skill;
      changes = [add(`system.skills.${key}.rank`, 1)];
      line = t("Done.Emitter.rank", { target: token.name, skill: game.i18n.localize(target.system?.skills?.[key]?.label ?? key) });
    } else if (benefit === "maneuver") line = t("Done.Emitter.maneuver", { target: token.name });
    else if (benefit === "strain") {
      const track = strainTrack(target, false) ?? "strain";
      const count = await recover(target, track, rankOf(actor, "Mechanics"));
      line = t(track === "wounds" ? "Done.Emitter.strainWounds" : "Done.Emitter.strain", { target: token.name, count });
    } else if (benefit === "patch") line = t("Done.Emitter.patch", { target: token.name, count: await recover(target, "wounds", 3) });
    // one benefit per Antique: re-marking it replaces the last one's changes
    await mark(target, { key: FMARK.emitter, name: t("Marker.Emitter", { benefit: t(`Emitter.${benefit}`) }), img: "icons/magic/lightning/orb-ball-blue.webp", changes, flags: { emitter: actor.uuid } });
    // the extra minion is a marker of its own: the group's size follows it (see register)
    if (minions) await mark(target, { key: FMARK.emitterMinion, name: t("Emitter.minion"), img: "icons/svg/upgrade.svg", flags: { extraMinion: 1 } });
    else if (marker(target, FMARK.emitterMinion)) await applyToTargetActor(target, { type: "remove-marker", key: FMARK.emitterMinion });
    if (!marker(actor, FMARK.emitterOn)) await mark(actor, { key: FMARK.emitterOn, name: t("Marker.EmitterOn"), img: "icons/magic/lightning/orb-ball-blue.webp" });
    return say([t("Done.EmitterOn", { name: actor.name, target: token.name }), line], "fa-solid fa-tower-broadcast");
  }

  static async _emitterOff(actor) {
    for (const other of this._emitted(actor)) {
      await applyToTargetActor(other, { type: "remove-marker", key: FMARK.emitter });
      if (marker(other, FMARK.emitterMinion)) await applyToTargetActor(other, { type: "remove-marker", key: FMARK.emitterMinion });
    }
    await applyToTargetActor(actor, { type: "remove-marker", key: FMARK.emitterOn });
  }

  /* -------------------------------------------- */
  /*  Turns                                       */
  /* -------------------------------------------- */

  /** The last turn seen per combat, and every turn already handled (a GM stepping back charges nobody twice). */
  static _turns = new Map();

  static async _onCombat(combat) {
    if (!game.users.activeGM?.isSelf || !this.enabled || !combat?.started) return;
    const key = turnKey(combat);
    const state = this._turns.get(combat.id) ?? { last: null, actorUuid: null, seen: new Set() };
    this._turns.set(combat.id, state);
    if (state.last === key) return;
    const leaving = state.actorUuid;
    const actor = currentCombatant(combat)?.actor ?? null;
    state.last = key;
    state.actorUuid = actor?.uuid ?? null;
    try {
      // Hunter-Killer Training's advantage is for the first turn only
      if (leaving && leaving !== actor?.uuid) {
        const gone = await fromUuid(leaving);
        if (gone && marker(gone, FMARK.firstTurn)) await applyToTargetActor(gone, { type: "remove-marker", key: FMARK.firstTurn });
      }
      if (!actor || state.seen.has(key)) return;
      state.seen.add(key);
      await atTurnStart(() => this._turnStart(actor));
    } catch (err) {
      CONFIG.logger?.warn?.("Unique abilities: the turn's start failed", err);
    }
  }

  static async _turnStart(actor) {
    if (marker(actor, FMARK.emitterOn)) {
      const track = await chargeStrain(actor, 2);
      await postLines([t(track === "wounds" ? "Done.EmitterPaidWounds" : "Done.EmitterPaid", { name: actor.name })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-tower-broadcast" });
    }
    const token = tokenOf(actor);
    if (!token || actor.type === "vehicle") return;
    for (const other of tokensNear(token, { side: "ally", band: "short", includeSelf: true })) {
      if (!marker(other.actor, FMARK.aura)) continue;
      const stats = actor.system?.stats ?? {};
      const wounds = Math.max(0, Number(stats.wounds?.value) || 0);
      const strain = Number(stats.strain?.max) > 0 ? Math.max(0, Number(stats.strain?.value) || 0) : 0;
      if (!wounds && !strain) return;
      const rows = [];
      if (wounds) rows.push({ reaction: "ua-auraWounds", group: "aura", actorUuid: actor.uuid, label: t("Card.AuraWounds", { name: token.name }) });
      if (strain) rows.push({ reaction: "ua-auraStrain", group: "aura", actorUuid: actor.uuid, label: t("Card.AuraStrain", { name: token.name }) });
      const { postReactions } = await import("./talent-reactions.js");
      // one aura per turn, whoever's it is
      return postReactions(rows, { speaker: ChatMessage.getSpeaker({ actor: other.actor }), intro: t("Card.Aura", { name: token.name, source: other.name }) });
    }
  }

  /* -------------------------------------------- */
  /*  Sessions                                    */
  /* -------------------------------------------- */

  static _session = null;

  /**
   * A new session began: a card offering Nature's Bounty, and Crippling Sickness for a session without the drug.
   * Nothing happens until its button is pressed: whoever sat a session out is not penalized (ruling). Active GM only.
   */
  static async _onSession() {
    const current = sessionId();
    const previous = this._session;
    this._session = current;
    if (previous === null || previous === current || !game.users.activeGM?.isSelf || !this.enabled) return;
    const rows = [];
    for (const actor of game.actors.filter((entry) => entry.type === "character")) {
      if (hasAbility(actor, ...ABILITY.bounty) && actor.flags?.starwarsffg?.naturesBounty !== current) rows.push({ reaction: "ua-bounty", actorUuid: actor.uuid, label: t("Card.Bounty", { name: actor.name, count: FRUITS }) });
      if (hasAbility(actor, ...ABILITY.blood) && hasAbility(actor, ...ABILITY.sickness) && ![previous, current].includes(actor.flags?.starwarsffg?.bloodDrug?.session)) rows.push({ reaction: "ua-missed", actorUuid: actor.uuid, label: t("Card.Missed", { name: actor.name }) });
    }
    // Sound Investments (helpers/talent-upgrades.js)
    rows.push(...TalentUpgrades.sessionRows(current));
    if (!rows.length) return;
    const { postReactions } = await import("./talent-reactions.js");
    await postReactions(rows, { speaker: { alias: t("NewSession") }, intro: t("Card.Session") });
  }

  /** Whether Crippling Sickness' setback for a missed drug is on. */
  static missedDrug(actor) {
    return !!marker(actor, FMARK.missedDrug) || companion(actor, "setback")?.system?.active === true;
  }

  /** A session without the blood drug: 2 strain, and 2 setback until it is taken. @returns {Promise<string>} */
  static async _missDrug(actor) {
    await chargeStrain(actor, 2);
    const setback = companion(actor, "setback");
    if (setback) await this._toggle(setback, true);
    else await mark(actor, { key: FMARK.missedDrug, name: t("Marker.MissedDrug"), img: "icons/svg/downgrade.svg", changes: skillChanges(actor, "setback", 2) });
    return t("Done.MissedDrug", { name: actor.name });
  }

  static async _clearMissed(actor) {
    await this._toggle(companion(actor, "setback"), false);
    await applyToTargetActor(actor, { type: "remove-marker", key: FMARK.missedDrug });
  }

  /** A press on the session card. @returns {Promise<string[]|false>} the lines to post, or false when nothing was done */
  static async sessionReact(key, actor) {
    if (key === "bounty") return (await this._mayBounty(actor)) ? this._bounty(actor) : false;
    if (this.drugged(actor)) return void ui.notifications.warn(t("Errors.Drugged", { name: actor.name })) ?? false;
    return [await this._missDrug(actor)];
  }

  /** Nature's Bounty once per session; the GM may go on anyway. */
  static async _mayBounty(actor) {
    if (actor.flags?.starwarsffg?.naturesBounty !== sessionId()) return true;
    const text = game.i18n.format("SWFFG.TalentUses.AlreadyUsed", { talent: "Nature's Bounty", period: game.i18n.localize("SWFFG.TalentUses.Period.session") });
    if (!game.user.isGM) return void ui.notifications.warn(text) ?? false;
    return (await DialogV2.confirm({ window: { title: "Nature's Bounty" }, content: `<p>${escapeHTML(text)} ${escapeHTML(t("Anyway"))}</p>`, rejectClose: false })) === true;
  }

  /** Call once at ready. */
  static register() {
    if (!this.enabled) return;
    this._session = sessionId();
    for (const combat of game.combats ?? []) if (combat.started) this._turns.set(combat.id, { last: turnKey(combat), actorUuid: currentCombatant(combat)?.actor?.uuid ?? null, seen: new Set([turnKey(combat)]) });
    Hooks.on("updateCombat", (combat) => this._onCombat(combat));
    Hooks.on("deleteCombat", (combat) => this._turns.delete(combat.id));
    for (const hook of ["createSetting", "updateSetting"]) {
      Hooks.on(hook, (setting) => {
        if (setting?.key === "starwarsffg.destinySession") this._onSession().catch((err) => CONFIG.logger?.warn?.("Unique abilities: the session's start failed", err));
      });
    }
    // The emitter's extra minion: the group's size is a field its sheet saves, so an effect on it would be
    // written into the group for good. It is changed for real as the marker comes and goes instead.
    const resize = (effect, delta) => {
      const actor = effect.parent;
      if (!game.users.activeGM?.isSelf || !effect.flags?.starwarsffg?.extraMinion || !(actor instanceof Actor) || actor.type !== "minion") return;
      const max = Math.max(1, (Number(actor._source.system?.quantity?.max) || 0) + delta);
      actor.update({ "system.quantity.max": max }).catch((err) => CONFIG.logger?.warn?.("Unique abilities: could not resize the group", err));
    };
    Hooks.on("createActiveEffect", (effect) => resize(effect, 1));
    Hooks.on("deleteActiveEffect", (effect) => resize(effect, -1));
  }
}
