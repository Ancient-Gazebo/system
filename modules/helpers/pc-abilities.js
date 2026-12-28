/**
 * The player characters' unique abilities and flaws (Tier 1, Tier 2, Flaw), under the Talent Automation
 * toggle. They are ability ITEMS, so they are looked up by name with hasAbility (helpers/unique-abilities.js);
 * the ones that stay on for a while (faces, forms, drugs, the emitter, the aura) are in helpers/pc-forms.js.
 *
 *   Roll dialog (Talents panel, through helpers/talent-options.js)
 *     Cybernetic Face without a face, Power Allocation, Personalized Rig, Everyone Has A Tell, Menacing Stare
 *     (both sides), A True Professional, Shift Never Ends, Brute Strength, Technological Incompatibility,
 *     Find The Manual, Double Agent, Edith's Insight, Been Around The Block (his own checks too)
 *   Around every check (TalentCombat.situation)
 *     Technological Incompatibility on tech skills, no face on Charm / Negotiation, Custom Arsenal's advantage,
 *     Hunter-Killer Training's first turn, the rooted Ancients' Ensnare
 *   Declaring an attack (TalentCombat.mayAttack)
 *     Antique Safeguards, Get Away From da Boss! on Godfrey, Harmless, an undetected Letha
 *   Force dice (RollBuilderFFG#_effectivePool)
 *     Gadencian Training's light pip, Blank's two boosts; the free dark pip is in helpers/force-points.js
 *   After Apply Damage (helpers/talent-reactions.js), Spend Results, the Pilot's Talent Actions
 */
import DestinySession from "./destiny-session.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import TwoWeapon from "./two-weapon.js";
import RangeBands from "./range-bands.js";
import CreatureSize from "./creature-size.js";
import PcForms, { FMARK, incapacitated } from "./pc-forms.js";
import { hasAbility } from "./unique-abilities.js";
import { checkCharacteristic } from "./characteristic-abilities.js";
import { MARK, askChoices, chargeStrain, marker, mayUse, payDestiny, postLines, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { mark, rankOf, recover, rollTalentCheck, skillChanges, skillKeyOf } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { activeCombat, currentCombatant } from "./combat-turns.js";
import { STATUS, findStatusEffect } from "./status-effects.js";
import { DicePoolFFG } from "../dice/pool.js";
import { escapeHTML } from "./html.js";
import { involuntaryStrain } from "./talent-upgrades.js";

const { DialogV2 } = foundry.applications.api;

const NAME = Object.freeze({
  faces: "Cybernetic Face",
  dual: "Dual Purpose",
  imbalance: "Magical Imbalance",
  tech: "Technological Incompatibility",
  arsenal: "Custom Arsenal",
  stare: "Menacing Stare",
  tell: "Everyone Has A Tell",
  hunter: "Hunter-Killer Training",
  allocation: "Power Allocation",
  harmless: "Harmless",
  safeguards: "Antique Safeguards",
  manual: "Find The Manual",
  professional: "A True Professional",
  shift: "Shift Never Ends",
  brute: "Brute Strength",
  boss: "Get Away From da Boss!",
  swing: "Swing 'Em Right Round",
  around: "Been Around The Block",
  mother: "Tell Your Mother I Said...",
  blank: "Blank",
  analyze: "Analyze Target",
  rig: "Personalized Rig",
  gadencian: "Gadencian Training",
  agent: "Double Agent",
  hardware: "Inadequate Hardware",
  insight: "Edith's Insight",
  camo: "Optical Camo",
  dash: "Blink Dash Propulsion System",
});

/** Names the table also spells another way. */
const ALIASES = { boss: ["Get Away From the Boss!"] };

const UMARK = Object.freeze({
  undetected: "talent-ua-undetected",
  shift: "talent-ua-shift",
  insight: "talent-ua-insight",
  grabbed: "talent-ua-grabbed",
  camo: "talent-ua-camo",
  dash: "talent-ua-dash",
});

/** Optical Camo: concealment, and the strain a Move costs under it. Blink Dash: the strain of one. */
const CAMO_DICE = 4;
const MOVE_STRAIN = 3;
/** The table's own switches for Wookiee Rage ("Wookie Rage (Damaged)", "(Critical)"), never doubled with a bonus. */
const RAGE = /^\s*wookiee?\s+rage\s*\(\s*(damaged|critical)/i;

/** Checks that are always an interaction with technology; the rest get a tick box. */
const TECH = ["computershacking", "computerssysops", "computers", "mechanics", "pilotingplanetary", "pilotingspace"];
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const ARSENAL_SIZE = 4;
const SUSPICION_WATCHED = 3;
const SUSPICION_EXPOSED = 5;

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.UniqueAbilities.${key}`, data) : game.i18n.localize(`SWFFG.UniqueAbilities.${key}`));
const sessionId = () => DestinySession.state().session ?? "first";
const has = (actor, which) => hasAbility(actor, NAME[which], ...(ALIASES[which] ?? []));
const used = (actor, name, period) => TalentUses.enabled && TalentUses.used(actor, slug(name), period);
const speakerOf = (actor) => ({ speaker: ChatMessage.getSpeaker({ actor }) });

async function confirm(title, text) {
  return (await DialogV2.confirm({ window: { title }, content: `<p>${escapeHTML(text)}</p>`, rejectClose: false })) === true;
}

/** A dialog with one line of text. @returns {Promise<?string>} */
async function askText(title, hint, label, value = "") {
  return DialogV2.prompt({
    window: { title },
    classes: ["dialog", "starwarsffg"],
    content: `<p class="notes">${escapeHTML(hint)}</p><div class="form-group"><label>${escapeHTML(label)}</label><input type="text" name="text" maxlength="300" value="${escapeHTML(value)}" autofocus /></div>`,
    ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.text.value.trim() },
    rejectClose: false,
  });
}

function oneTarget(actor) {
  const targets = targetsOf(actor);
  if (targets.length === 1) return targets[0];
  ui.notifications.warn(t("Errors.OneTarget"));
  return null;
}

/** The characters with an ability, wherever they are. */
const holders = (which) => (game.actors?.contents ?? []).filter((actor) => actor.type === "character" && has(actor, which));

/** The band between two actors' tokens, or null when either has none in view. */
function bandBetween(a, b) {
  const one = tokenOf(a);
  const two = tokenOf(b);
  return one && two ? RangeBands.measure(one, two)?.band ?? null : null;
}

/** "Identical" weapons (ruling): the same weapon, by its name or, for a renamed copy, the OggDude entry it came from. */
function sameWeapon(a, b) {
  const name = (item) => String(item.name ?? "").trim().toLowerCase();
  const entry = (item) => String(item.flags?.starwarsffg?.ffgimportid ?? "");
  return name(a) === name(b) || (entry(a) !== "" && entry(a) === entry(b));
}

const within = (band, reach) => {
  const bands = ["engaged", "short", "medium", "long", "extreme"];
  return bands.indexOf(band) >= 0 && bands.indexOf(band) <= bands.indexOf(reach);
};

/** A body to pick up: defeated, unconscious or past a threshold, whoever it was. */
function isBody(token) {
  const actor = token?.actor;
  if (!actor || !["character", "nemesis", "rival", "minion"].includes(actor.type)) return false;
  const defeated = CONFIG.specialStatusEffects?.DEFEATED ?? "dead";
  return incapacitated(actor) || !!token.combatant?.isDefeated || [defeated, "unconscious"].some((status) => findStatusEffect(actor, status));
}

/** Whether a hit that did this many wounds took someone down: past the threshold, or a minion of a group lost. */
export function tookDown(actor, applied, pool) {
  if (incapacitated(actor)) return true;
  if (actor?.type !== "minion" || pool === "strain") return false;
  const unit = Number(actor.system?.unit_wounds?.value) || 0;
  const wounds = Number(actor.system?.stats?.wounds?.value) || 0;
  if (!unit) return false;
  const lost = (value) => Math.max(0, Math.floor((value - 1) / unit));
  return lost(wounds) > lost(wounds - applied);
}

export default class PcAbilities {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static has(actor, which) {
    return this.enabled && has(actor, which);
  }

  /* -------------------------------------------- */
  /*  The roll dialog's Talents panel             */
  /* -------------------------------------------- */

  static options({ app, actor, item, skill, add }) {
    const kind = normalize(skill);
    const weapon = item?.type === "weapon" ? item : null;
    const swaps = Boolean(app.profile?.rebuild) && Boolean(skill);
    const targets = targetsOf(actor);

    if (kind === "coercion" && has(actor, "faces") && !PcForms.wornFace(actor)) {
      add({ key: "ua-noFace", talent: NAME.faces, label: t("Roll.NoFace"), strain: 2, apply: (pool) => {
        pool.success += 1;
        pool.advantage += 1;
      } });
    }
    if (["computershacking", "computerssysops"].includes(kind) && has(actor, "allocation")) {
      add({ key: "ua-allocation", talent: NAME.allocation, label: t("Roll.Allocation"), kind: "count", max: 2, strainPer: 0, woundsPer: 1, apply: (pool, count) => (pool.success += count) });
    }
    if (["computershacking", "computerssysops"].includes(kind) && has(actor, "rig")) {
      add({ key: "ua-rig", talent: NAME.rig, label: t("Roll.Rig"), strain: 2, apply: (pool) => pool.upgrade(1) });
    }
    // the Crafting Wizard adds these itself to a Droid Directives craft
    if (kind === "computerssysops" && item?.type !== "crafting" && has(actor, "manual")) {
      const count = rankOf(actor, "Knowledge (The Nexus)") || rankOf(actor, "Knowledge-The-Nexus");
      if (count) add({ key: "ua-manual", talent: NAME.manual, label: t("Roll.Manual", { count }), apply: (pool) => (pool.boost += count) });
    }
    if (has(actor, "tell")) {
      const perception = skillKeyOf(actor, "Perception");
      if (kind === "perception") add({ key: "ua-tell", talent: NAME.tell, label: t("Roll.Tell"), apply: (pool) => (pool.boost += 2) });
      else if (kind === "discipline" && swaps && perception) add({ key: "ua-tell", talent: NAME.tell, label: t("Roll.TellSwap"), swap: { skill: perception, characteristic: null }, apply: (pool) => (pool.boost += 2) });
    }
    if (kind === "deception" && has(actor, "stare")) {
      const count = rankOf(actor, "Coercion");
      if (count) add({ key: "ua-stare", talent: NAME.stare, label: t("Roll.Stare", { count }), period: "encounter", apply: (pool) => (pool.boost += count) });
    }
    if (kind === "discipline") {
      for (const target of targets.filter((token) => has(token.actor, "stare"))) {
        const count = rankOf(target.actor, "Coercion");
        // hers to use: her encounter's use is spent, on somebody else's roll
        if (count) add({ key: `ua-stare-${target.id}`, talent: NAME.stare, label: t("Roll.StareAgainst", { name: target.name, count }), period: "encounter", actorUuid: target.actor.uuid, apply: (pool) => (pool.setback += count) });
      }
    }
    if (kind === "stealth" && has(actor, "professional")) add({ key: "ua-professional", talent: NAME.professional, label: t("Roll.Professional"), apply: (pool) => pool.upgrade(2) });
    if (["medicine", "charm", "negotiation"].includes(kind) && has(actor, "shift")) {
      const patient = marker(actor, UMARK.shift);
      if (patient) add({ key: "ua-shift", talent: NAME.shift, label: t("Roll.Shift", { name: patient.flags.starwarsffg.patient ?? "" }), apply: (pool) => (pool.boost += 2) });
    }
    if (weapon && swaps && kind === "rangedlight" && has(actor, "brute") && TalentAutomation.isThrown(weapon)) {
      add({ key: "ua-brute", talent: NAME.brute, label: t("Roll.Brute"), swap: { skill, characteristic: "Brawn" } });
    }
    if (skill && !TECH.includes(kind) && has(actor, "tech")) add({ key: "ua-tech", talent: NAME.tech, label: t("Roll.Tech"), apply: (pool) => pool.upgradeDifficulty(1) });
    if (SOCIAL.includes(kind) && has(actor, "agent") && this.suspicion(actor) >= SUSPICION_WATCHED) {
      // her secret: nothing about it is said in the chat
      add({ key: "ua-agent", talent: NAME.agent, label: t("Roll.Agent"), quiet: true, apply: (pool) => (pool.threat = (Number(pool.threat) || 0) + 2) });
    }
    if (marker(actor, UMARK.insight)) add({ key: "ua-insight", talent: NAME.insight, label: t("Roll.Insight"), apply: (pool) => pool.upgrade(1) });

    // Been Around The Block: an ally's check within short range, or his own
    for (const helper of holders("around").sort((a, b) => Number(!!tokenOf(b)) - Number(!!tokenOf(a)))) {
      const self = helper.uuid === actor.uuid || helper.id === actor.id;
      const band = self ? "engaged" : bandBetween(actor, helper);
      if (!self && (!actor.hasPlayerOwner || (band && !within(band, "short")))) continue;
      add({
        key: "ua-around",
        talent: NAME.around,
        label: t(self ? "Roll.AroundSelf" : band ? "Roll.Around" : "Roll.AroundUnmeasured", { name: helper.name }),
        strain: 2,
        // the strain is his, whoever rolls
        actorUuid: self ? actor.uuid : (tokenOf(helper)?.actor ?? helper).uuid,
        visible: (dialog) => ["Cunning", "Intellect"].includes(checkCharacteristic(dialog, actor, skill)),
        apply: (pool) => {
          pool.upgrade(1);
          pool.boost += 1;
        },
      });
      break;
    }
  }

  /** Custom Arsenal: the four weapons picked for this session. */
  static inArsenal(actor, item) {
    if (!this.enabled || !item?.id || !has(actor, "arsenal")) return false;
    const record = actor.flags?.starwarsffg?.customArsenal;
    return record?.session === sessionId() && (record.ids ?? []).includes(item.id);
  }

  /* -------------------------------------------- */
  /*  Around a check                              */
  /* -------------------------------------------- */

  static situation(actor, weapon, kind, targets, skill, out) {
    if (!this.enabled || !actor) return;
    if (!weapon && TECH.includes(skill) && has(actor, "tech")) {
      out.upgradeDifficulty += 1;
      out.lines.push(t("Lines.Tech"));
    }
    if (!weapon && ["charm", "negotiation"].includes(skill) && has(actor, "faces") && !PcForms.wornFace(actor)) {
      out.upgradeDifficulty += 2;
      out.lines.push(t("Lines.NoFace"));
    }
    if (weapon && this.inArsenal(actor, weapon)) {
      out.advantage = (out.advantage ?? 0) + 1;
      out.lines.push(t("Lines.Arsenal"));
    }
    // her own first turn: not a check between the initiative roll and it
    const acting = marker(actor, FMARK.firstTurn) ? currentCombatant()?.actor : null;
    if (marker(actor, FMARK.firstTurn) && (!acting || acting.uuid === actor.uuid)) {
      out.advantage = (out.advantage ?? 0) + 2;
      out.lines.push(t("Lines.FirstTurn"));
    }
    if (weapon && ["melee", "brawl", "lightsaber"].includes(skill) && PcForms.rooted(actor)) {
      out.qualities ??= [];
      out.qualities.push({ name: "Ensnare", rank: 2 });
      out.lines.push(t("Lines.Rooted"));
    }
    if (weapon && ["melee", "brawl"].includes(skill)) {
      if (marker(actor, UMARK.dash)) {
        out.consumeOwn.push(UMARK.dash);
        const owned = ((game.ffg?.SpecialAmmo?.withAmmo(weapon) ?? weapon).system?.itemmodifier ?? []).some((quality) => normalize(quality?.name) === "knockdown");
        if (!owned) {
          out.qualities ??= [];
          out.qualities.push({ name: "Knockdown", rank: 0 });
        }
        out.lines.push(t("Lines.Dash"));
      }
      const rage = this.rage(actor);
      if (rage && hasAbility(actor, "Wookiee Rage", "Wookie Rage") && !this._rageItems(actor).length) {
        out.damage = (out.damage ?? 0) + rage;
        out.damageFrom = [...(out.damageFrom ?? []), "Wookiee Rage"];
        out.lines.push(t("Lines.Rage", { count: rage }));
      }
    }
    // attacking ends "undetected"
    if (weapon && marker(actor, UMARK.undetected)) {
      out.consumeOwn.push(UMARK.undetected);
    }
  }

  /** Wookiee Rage's damage now: 2 critically injured, else 1 wounded. */
  static rage(actor) {
    if ((actor?.items ?? []).some((item) => item.type === "criticalinjury" && !item.flags?.starwarsffg?.critSuppressed)) return 2;
    return Number(actor?.system?.stats?.wounds?.value) > 0 ? 1 : 0;
  }

  static _rageItems(actor) {
    return (actor?.items ?? []).filter((item) => item.type === "ability" && RAGE.test(item.name));
  }

  /** Switch the character's own Wookiee Rage abilities to what its wounds and Critical Injuries say. */
  static async _syncRage(actor) {
    const items = this._rageItems(actor);
    if (!items.length) return;
    const wanted = { damaged: 1, critical: 2 };
    const rage = this.rage(actor);
    const updates = items.map((item) => ({ item, active: rage === wanted[item.name.match(RAGE)[1].toLowerCase()] })).filter(({ item, active }) => (item.system?.active === true) !== active);
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates.map(({ item, active }) => ({ _id: item.id, "system.active": active })));
  }

  /** The Pilot's Move: 3 strain under Optical Camo, "which cannot be reduced". */
  static async onMove(actor) {
    if (!this.enabled || !marker(actor, UMARK.camo)) return;
    const track = await chargeStrain(actor, MOVE_STRAIN);
    await postLines([t(track === "wounds" ? "Done.CamoMoveWounds" : "Done.CamoMove", { name: actor.name, count: MOVE_STRAIN })], { ...speakerOf(actor), icon: "fa-solid fa-ghost" });
  }

  /** Whether melee attacks reach past engaged (a rooted Ancient: short range). */
  static longMelee(actor) {
    return this.enabled && PcForms.rooted(actor);
  }

  /* -------------------------------------------- */
  /*  Declaring an attack                         */
  /* -------------------------------------------- */

  /**
   * @param {Actor} actor  the attacker
   * @param {?Item} item
   * @param {?string} skillName  a combat skill rolled without a weapon
   * @returns {Promise<boolean>} whether the attack may be made
   */
  static async mayAttack(actor, item, skillName = null) {
    if (!this.enabled || !actor) return true;
    const attack = ["weapon", "shipweapon"].includes(item?.type) || (!item && skillName && CONFIG.FFG?.skills?.[skillName]?.type === "Combat");
    if (!attack) return true;

    if (has(actor, "safeguards")) {
      const text = t("Attack.Safeguards", { name: actor.name });
      if (!game.user.isGM) {
        ui.notifications.warn(text);
        return false;
      }
      if (!(await confirm(NAME.safeguards, `${text} ${t("Anyway")}`))) return false;
    }
    if (!item) return true;
    const targets = targetsOf(actor);

    // Godfrey behind Buggsy: nobody may target him, the GM included
    const guarded = targets.filter((token) => marker(token.actor, MARK.bodyGuard)?.flags?.starwarsffg?.untargetable);
    if (guarded.length) {
      ui.notifications.warn(t("Attack.Untargetable", { name: guarded.map((token) => token.name).join(", "), guard: marker(guarded[0].actor, MARK.bodyGuard).flags.starwarsffg.guardName ?? "" }));
      return false;
    }

    const unseen = targets.filter((token) => marker(token.actor, UMARK.undetected));
    if (unseen.length) {
      const text = t("Attack.Undetected", { name: unseen.map((token) => token.name).join(", ") });
      if (!game.user.isGM) {
        ui.notifications.warn(text);
        return false;
      }
      if (!(await confirm(marker(unseen[0].actor, UMARK.undetected).name, `${text} ${t("Anyway")}`))) return false;
    }

    for (const token of targets.filter((entry) => has(entry.actor, "harmless"))) {
      const band = bandBetween(actor, token.actor);
      if (band && !within(band, "medium")) continue;
      if (!(await confirm(NAME.harmless, t("Attack.Harmless", { name: token.name, attacker: actor.name })))) return false;
      const track = await chargeStrain(actor, 2);
      await postLines([t(track === "wounds" ? "Done.HarmlessWounds" : "Done.Harmless", { attacker: actor.name, name: token.name })], { ...speakerOf(token.actor), icon: "fa-solid fa-heart" });
    }
    return true;
  }

  /* -------------------------------------------- */
  /*  Force dice                                  */
  /* -------------------------------------------- */

  /** Gadencian Training's light pip and Blank's boosts, on a copy of a pool with Force dice. */
  static forceLayer(builder, pool) {
    if (!this.enabled || !(Number(pool?.force) > 0)) return pool;
    const actor = builder?.roll?.data?.document;
    if (!(actor instanceof Actor)) return pool;
    const light = has(actor, "gadencian") ? 1 : 0;
    const blank = targetsOf(actor).some((token) => has(token.actor, "blank")) ? 2 : 0;
    if (!light && !blank) return pool;
    const copy = new DicePoolFFG(pool);
    copy.source = pool.source;
    copy.light += light;
    copy.boost += blank;
    return copy;
  }

  /** Whether one dark pip of this roller's check is free: once per encounter. */
  static freeDark(actor) {
    return this.enabled && has(actor, "gadencian") && !used(actor, NAME.gadencian, "encounter");
  }

  static async spendFreeDark(actor) {
    await stampUse(actor, NAME.gadencian, "encounter");
  }

  /* -------------------------------------------- */
  /*  Buggsy's Body Guard                         */
  /* -------------------------------------------- */

  /**
   * Body Guard ranks, Get Away From da Boss!'s one included. A Body Guard talent sitting on the sheet by itself (a
   * tree's talents are not items) is that rank added by hand already: it is not counted twice.
   */
  static bodyGuardRanks(actor) {
    const byHand = (actor?.items?.contents ?? []).some((item) => item.type === "talent" && /^\s*body\s*guard\s*$/i.test(item.name));
    return talentRanks(actor, "Body Guard") + (this.has(actor, "boss") && !byHand ? 1 : 0);
  }

  /** Further flags for the guard's marker on an ally: Godfrey cannot be targeted while Buggsy covers him. */
  static guardFlags(guard, ally) {
    if (!this.has(guard, "boss")) return {};
    return has(ally, "around") || /\bgodfrey\b/i.test(ally?.name ?? "") ? { untargetable: true } : {};
  }

  /** The guard's marker on an ally, as {@link mark} takes it: Personal Body Guard, from the Pilot or the Dodge prompt. */
  static guardMarker(guard, ally, count) {
    return {
      key: MARK.bodyGuard,
      name: game.i18n.format("SWFFG.TalentCombat.Marker.BodyGuard", { name: guard.name, count }),
      img: "icons/svg/holy-shield.svg",
      flags: { incomingUpgrades: count, ...this.guardFlags(guard, ally), guard: guard.uuid, guardName: guard.name },
      // the Body Guard maneuver's own lifetime: until the guard's next turn begins
      life: { untilNextTurnStart: true, turnOf: guard.uuid },
    };
  }

  /** Who may Block or Deflect for a target besides itself: the one guarding it, with the ability. */
  static blocker(targetActor) {
    const guard = this.enabled ? marker(targetActor, MARK.bodyGuard)?.flags?.starwarsffg?.guard : null;
    const actor = guard ? fromUuidSync(guard, { strict: false }) : null;
    const resolved = actor?.documentName === "Token" ? actor.actor : actor;
    if (resolved && has(resolved, "boss")) return resolved;
    // Circle of Protection: an engaged ally's own Block or Deflect (helpers/talent-upgrades.js)
    const own = tokenOf(targetActor);
    if (!own) return null;
    return tokensNear(own, { side: "ally", band: "engaged" }).map((token) => token.actor).find((ally) => talentRanks(ally, "Circle of Protection") > 0 && (talentRanks(ally, "Block") > 0 || talentRanks(ally, "Deflect") > 0)) ?? null;
  }

  /** Damage from a swung body lands on it too. @returns {Promise<?string>} a line for the damage card */
  static async swungDamage(itemData, damage, hits) {
    const uuid = itemData?.flags?.starwarsffg?.swung?.victim;
    const victim = this.enabled && uuid ? await fromUuid(uuid).catch(() => null) : null;
    if (!victim || !(damage > 0)) return null;
    const soak = Number(victim.system?.stats?.soak?.value) || 0;
    const applied = Math.max(0, damage - soak) * Math.max(1, hits);
    if (applied) await applyToTargetActor(victim, { type: "damage", path: "system.stats.wounds.value", delta: applied });
    return t("Done.Swung", { name: victim.name, count: applied });
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static handles(key) {
    return String(key ?? "").startsWith("ua-");
  }

  static pilotEntries(actor) {
    if (!this.enabled || !actor) return [];
    const out = [];
    const entry = (key, talent, label, icon, extra = {}) => out.push({ key: `ua-${key}`, talent, label: label ?? talent, icon, tooltip: t(`Pilot.${key}`), ...extra });
    if (marker(actor, UMARK.grabbed)) entry("break", "Break Free", t("Label.Break"), "fa-solid fa-hands-bound", { action: true });
    // everything else is a player character's (or an NPC built like one)
    if (!["character", "nemesis", "rival"].includes(actor.type)) return out;
    out.push(...PcForms.pilotEntries(actor));

    if (has(actor, "dual")) entry("dual", NAME.dual, null, "fa-solid fa-guns");
    if (has(actor, "arsenal")) {
      const picked = actor.flags?.starwarsffg?.customArsenal;
      const count = picked?.session === sessionId() ? picked.ids.length : 0;
      entry("arsenal", NAME.arsenal, t("Label.Arsenal", { count, max: ARSENAL_SIZE }), "fa-solid fa-toolbox", { active: count > 0 });
    }
    if (has(actor, "hunter")) {
      const unseen = !!marker(actor, UMARK.undetected);
      if (!unseen) entry("hunter", NAME.hunter, null, "fa-solid fa-user-ninja");
      entry("undetected", `${NAME.hunter} (Undetected)`, t(unseen ? "Label.Seen" : "Label.Undetected"), "fa-solid fa-eye-slash", { active: unseen });
    } else {
      // hidden by No Witnesses: a way to end it by hand
      const hidden = marker(actor, UMARK.undetected);
      if (hidden) entry("undetected", hidden.name, t("Label.Seen"), "fa-solid fa-eye-slash", { active: true, tooltip: t("Label.Seen") });
    }
    if (has(actor, "camo")) {
      const on = !!marker(actor, UMARK.camo);
      entry("camo", NAME.camo, t(on ? "Label.CamoOff" : "Label.Camo"), "fa-solid fa-ghost", on ? { active: true } : { maneuver: true, used: used(actor, NAME.camo, "encounter") });
    }
    if (has(actor, "dash")) entry("dash", NAME.dash, t("Label.Dash"), "fa-solid fa-forward-fast", { maneuver: true, active: !!marker(actor, UMARK.dash) });
    if (has(actor, "shift")) entry("shift", NAME.shift, null, "fa-solid fa-user-doctor", { used: used(actor, NAME.shift, "session") && used(actor, `${NAME.shift} Again`, "encounter"), active: !!marker(actor, UMARK.shift) });
    if (has(actor, "mother")) entry("mother", NAME.mother, null, "fa-solid fa-comment-dots", { maneuver: true });
    if (has(actor, "around")) entry("direct", `${NAME.around} (Buggsy)`, t("Label.Direct"), "fa-solid fa-bullhorn", { used: used(actor, NAME.around, "round") });
    if (has(actor, "rig")) entry("rig", `${NAME.rig} (Reveal)`, t("Label.Rig"), "fa-solid fa-folder-tree", { used: used(actor, `${NAME.rig} Reveal`, "session") });
    if (has(actor, "insight")) {
      entry("declare", NAME.insight, t("Label.Declare"), "fa-solid fa-wand-magic-sparkles", { used: used(actor, NAME.insight, "encounter") });
      entry("simulate", `${NAME.insight} (Question)`, t("Label.Simulate"), "fa-solid fa-diagram-project", { used: used(actor, `${NAME.insight} Question`, "encounter") });
    }
    if (has(actor, "swing")) {
      // someone standing is grabbed with an action and a check, a body is picked up with a maneuver
      const targets = targetsOf(actor);
      const body = targets.length === 1 && isBody(targets[0]);
      entry("grab", NAME.swing, t(body ? "Label.GrabBody" : "Label.Grab"), "fa-solid fa-hand-back-fist", body ? { maneuver: true } : { action: true });
      if (this._swung(actor).length) entry("letGo", `${NAME.swing} (Let Go)`, t("Label.LetGo"), "fa-solid fa-hand");
    }
    if (hasAbility(actor, "Strength of the Ancients")) entry("tree", "Strength of the Ancients (Tree)", t("Label.Tree"), "fa-solid fa-tree-city", { action: true });
    if (has(actor, "agent") && actor.isOwner) entry("suspicion", NAME.agent, t("Label.Suspicion", { count: this.suspicion(actor), max: SUSPICION_EXPOSED }), "fa-solid fa-user-secret", { active: this.suspicion(actor) >= SUSPICION_WATCHED });
    if (has(actor, "tech") && game.user.isGM) entry("malfunction", NAME.tech, t("Label.Malfunction"), "fa-solid fa-plug-circle-xmark", { used: used(actor, NAME.tech, "session") });
    return out;
  }

  static async run(actor, fullKey, pilot = {}) {
    if (!actor?.isOwner || !this.enabled) return;
    if (PcForms.handles(fullKey)) return PcForms.run(actor, fullKey, pilot);
    const say = (lines, icon) => postLines([].concat(lines), { ...speakerOf(actor), icon });
    const destiny = async (lines, icon) => {
      const paid = await payDestiny(actor);
      return say([].concat(lines, DestinySession.spentText(paid.side, paid.pool)), icon);
    };
    switch (String(fullKey).replace(/^ua-/, "")) {
      case "dual":
        return this._dual(actor, say);
      case "arsenal":
        return this._pickArsenal(actor, say);
      case "hunter":
        return this._hunter(actor);
      case "undetected": {
        const unseen = !!marker(actor, UMARK.undetected);
        if (unseen) await applyToTargetActor(actor, { type: "remove-marker", key: UMARK.undetected });
        else await this._hide(actor);
        return say(t(unseen ? "Done.Seen" : "Done.Undetected", { name: actor.name }), "fa-solid fa-eye-slash");
      }
      case "camo": {
        if (marker(actor, UMARK.camo)) {
          await applyToTargetActor(actor, { type: "remove-marker", key: UMARK.camo });
          return say(t("Done.CamoOff", { name: actor.name }), "fa-solid fa-ghost");
        }
        if (!(await mayUse(actor, NAME.camo, "encounter")) || !(await (pilot.spendManeuver ?? (async () => true))())) return;
        // concealment as Alter's Smog puts it on (helpers/force-effects.js reads both)
        const setback = { setback: CAMO_DICE };
        await mark(actor, {
          key: UMARK.camo,
          name: NAME.camo,
          img: "icons/svg/invisible.svg",
          changes: skillChanges(actor, "boost", CAMO_DICE, ["stealth"]),
          flags: { forceConceal: CAMO_DICE, forceSituation: [{ side: "against", attack: true, ranged: true, add: setback }, { side: "against", skills: ["perception", "vigilance"], add: setback }] },
          life: { encounter: true },
        });
        await stampUse(actor, NAME.camo, "encounter");
        return say(t("Done.Camo", { name: actor.name, count: CAMO_DICE }), "fa-solid fa-ghost");
      }
      case "dash":
        return this._dash(actor, pilot, say);
      case "shift":
        return this._shift(actor, say);
      case "mother": {
        const target = oneTarget(actor);
        if (!target) return;
        const band = bandBetween(actor, target.actor);
        if (band && !within(band, "short")) ui.notifications.warn(t("Errors.NotShort", { name: target.name }));
        return rollTalentCheck(actor, { key: fullKey, talent: NAME.mother, skills: ["Coercion"], difficulty: 2, pilot, asManeuver: true, data: { targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "direct": {
        const boss = holders("swing")[0] ?? holders("boss")[0];
        if (!boss) return ui.notifications.warn(t("Errors.NoBuggsy"));
        return this._direct(actor, (tokenOf(boss)?.actor ?? boss).uuid);
      }
      case "rig": {
        const name = `${NAME.rig} Reveal`;
        if (!(await mayUse(actor, name, "session"))) return;
        await destiny(t("Done.Rig", { name: actor.name }), "fa-solid fa-folder-tree");
        return stampUse(actor, name, "session");
      }
      case "declare": {
        if (!(await mayUse(actor, NAME.insight, "encounter"))) return;
        const text = await askText(NAME.insight, t("Ask.Declare"), t("Text"));
        if (!text) return;
        await stampUse(actor, NAME.insight, "encounter");
        return say([t("Done.Declare", { name: actor.name }), text], "fa-solid fa-wand-magic-sparkles");
      }
      case "simulate": {
        const name = `${NAME.insight} Question`;
        if (!(await mayUse(actor, name, "encounter"))) return;
        const text = await askText(NAME.insight, t("Ask.Simulate"), t("Question"));
        if (!text) return;
        await destiny([t("Done.Simulate", { name: actor.name }), text], "fa-solid fa-diagram-project");
        await stampUse(actor, name, "encounter");
        // the party may act on the answer until the encounter ends: a tick box on their checks
        for (const ally of this._party(actor)) await mark(ally, { key: UMARK.insight, name: NAME.insight, img: "icons/svg/eye.svg", life: { encounter: true } });
        return;
      }
      case "grab": {
        const target = oneTarget(actor);
        if (!target) return;
        if (isBody(target)) {
          if (this._swung(actor).some((weapon) => weapon.flags.starwarsffg.swung.body === target.actor.uuid)) return ui.notifications.warn(t("Errors.SwingHeld", { name: target.name }));
          if (!(await (pilot.spendManeuver ?? (async () => true))())) return;
          // whoever was held while still standing: the struggle is over, the grip is not
          if (marker(target.actor, UMARK.grabbed)) await this._free(target.actor);
          const large = await this._swing(actor, target.actor, target.name);
          return say(t(large ? "Done.GrabBodyLarge" : "Done.GrabBody", { name: actor.name, target: target.name }), "fa-solid fa-hand-back-fist");
        }
        if (!["minion", "rival"].includes(target.actor.type)) return ui.notifications.warn(t("Errors.SwingWho"));
        const against = await this._resists(target.actor);
        if (!against) return;
        return rollTalentCheck(actor, { key: fullKey, talent: NAME.swing, skills: ["Athletics"], opposed: { actor: target.actor, skill: against }, pilot, data: { targetUuid: target.document.uuid, targetName: target.name } });
      }
      case "letGo": {
        const names = [];
        for (const weapon of this._swung(actor)) names.push(await this._release(actor, weapon));
        return say(t("Done.LetGo", { name: actor.name, target: names.filter(Boolean).join(", ") }), "fa-solid fa-hand");
      }
      case "break": {
        const holder = await fromUuid(marker(actor, UMARK.grabbed)?.flags?.starwarsffg?.holder ?? "").catch(() => null);
        if (!holder) {
          await this._free(actor);
          return say(t("Done.Broke", { name: actor.name, holder: "" }), "fa-solid fa-hands-bound");
        }
        return rollTalentCheck(actor, { key: fullKey, talent: t("Label.Break"), skills: ["Athletics", "Coordination"], opposed: { actor: holder, skill: "Athletics" }, pilot });
      }
      case "tree":
        await pilot.spendAction?.();
        return say(t("Done.Tree", { name: actor.name }), "fa-solid fa-tree-city");
      case "suspicion":
        return this._suspicion(actor);
      case "malfunction": {
        if (!game.user.isGM || !(await mayUse(actor, NAME.tech, "session"))) return;
        const empty = DestinySession.emptyReason("dark");
        if (empty) return ui.notifications.warn(empty);
        // the GM's own Destiny Point, not her side's
        const pool = await DestinySession.spend("dark");
        await stampUse(actor, NAME.tech, "session");
        return say([t("Done.Malfunction", { name: actor.name }), DestinySession.spentText("dark", pool)], "fa-solid fa-plug-circle-xmark");
      }
    }
  }

  /** The user's party: the player characters, by their tokens on this scene when there are any. */
  static _party(actor) {
    const out = new Map([[actor.uuid, actor]]);
    const tokens = (canvas?.tokens?.placeables ?? []).filter((token) => token.actor?.type === "character" && token.actor.hasPlayerOwner);
    if (tokens.length) for (const token of tokens) out.set(token.actor.uuid, token.actor);
    else for (const other of game.actors.filter((entry) => entry.type === "character" && entry.hasPlayerOwner)) out.set(other.uuid, other);
    return [...out.values()];
  }

  /* ---------- Blink Dash ---------- */

  /** A Move that reaches medium range for 3 strain; into an enemy, the next Brawl or Melee attack knocks down. */
  static async _dash(actor, pilot, say) {
    const how = await DialogV2.wait({
      window: { title: NAME.dash, icon: "fa-solid fa-forward-fast" },
      classes: ["dialog", "starwarsffg"],
      content: `<p>${escapeHTML(t("Ask.Dash", { count: MOVE_STRAIN }))}</p>`,
      buttons: [
        { action: "engage", icon: "fa-solid fa-hand-fist", label: t("Label.DashEngage"), default: true },
        { action: "move", icon: "fa-solid fa-forward-fast", label: t("Label.DashMove") },
      ],
      rejectClose: false,
    });
    if (!["engage", "move"].includes(how)) return;
    // the Pilot's own Move, so what counts or limits one does the same here
    let moved = false;
    const pay = async () => (moved = (await (pilot.spendManeuver ?? (async () => true))()) !== false);
    await game.ffg.CharacterPilot.performManeuver(actor, "move", { pay });
    if (!moved) return;
    const track = await chargeStrain(actor, MOVE_STRAIN);
    if (how === "engage") await mark(actor, { key: UMARK.dash, name: t("Marker.Dash"), img: "icons/svg/falling.svg", life: { untilEndOfNextTurn: true } });
    return say([t(track === "wounds" ? "Done.DashWounds" : "Done.Dash", { name: actor.name, count: MOVE_STRAIN }), ...(how === "engage" ? [t("Done.DashEngage", { name: actor.name })] : [])], "fa-solid fa-forward-fast");
  }

  /** Call once, at ready: Wookiee Rage follows wounds and Critical Injuries, on the client that changed them. */
  static register() {
    if (!this.enabled) return;
    const sync = (actor, userId) => {
      if (userId !== game.user.id || !(actor instanceof Actor)) return;
      this._syncRage(actor).catch((err) => CONFIG.logger?.warn?.("Wookiee Rage failed", err));
    };
    Hooks.on("updateActor", (actor, changes, _options, userId) => foundry.utils.hasProperty(changes, "system.stats.wounds") && sync(actor, userId));
    const crit = (item, userId) => item.type === "criticalinjury" && sync(item.parent, userId);
    Hooks.on("createItem", (item, _options, userId) => crit(item, userId));
    Hooks.on("deleteItem", (item, _options, userId) => crit(item, userId));
    Hooks.on("updateItem", (item, _changes, _options, userId) => crit(item, userId));
    // wounds from before this was switched on
    if (game.users.activeGM?.isSelf) for (const actor of game.actors) sync(actor, game.user.id);
  }

  /* ---------- Dual Purpose ---------- */

  static async _dual(actor, say) {
    const weapons = actor.items.filter((item) => item.type === "weapon");
    if (weapons.length < 2) return ui.notifications.warn(t("Errors.TwoWeapons"));
    // the pair in use, else the first two of the same weapon
    const twin = weapons.find((item) => weapons.some((other) => other !== item && sameWeapon(item, other)));
    const pair = { first: twin?.id, second: weapons.find((item) => twin && item !== twin && sameWeapon(item, twin))?.id };
    const now = (which) => weapons.find((item) => item.flags?.starwarsffg?.dualPurpose === which)?.id ?? pair[which];
    const select = (which, label) => `<div class="form-group"><label>${escapeHTML(label)}</label><select name="${which}">${weapons.map((item) => `<option value="${item.id}" ${item.id === now(which) ? "selected" : ""}>${escapeHTML(item.name)}</option>`).join("")}</select></div>`;
    const pick = await DialogV2.prompt({
      window: { title: NAME.dual, icon: "fa-solid fa-guns" },
      classes: ["dialog", "starwarsffg"],
      content: `<p class="notes">${escapeHTML(t("Ask.Dual"))}</p>${select("first", t("DualFirst"))}${select("second", t("DualSecond"))}`,
      ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => ({ first: button.form.elements.first.value, second: button.form.elements.second.value }) },
      rejectClose: false,
    });
    if (!pick) return;
    const [first, second] = [actor.items.get(pick.first), actor.items.get(pick.second)];
    if (!first || !second || first === second) return ui.notifications.warn(t("Errors.TwoWeapons"));
    if (!sameWeapon(first, second)) {
      const text = t("Errors.NotIdentical");
      if (!game.user.isGM) return ui.notifications.warn(text);
      if (!(await confirm(NAME.dual, `${text} ${t("Anyway")}`))) return;
    }
    await actor.updateEmbeddedDocuments("Item", weapons.filter((item) => item.flags?.starwarsffg?.dualPurpose || item === first || item === second).map((item) => ({ _id: item.id, "flags.starwarsffg.dualPurpose": item === first ? "first" : item === second ? "second" : null })));
    return say(t("Done.Dual", { name: actor.name, first: first.name, second: second.name }), "fa-solid fa-guns");
  }

  /** The imprint of each weapon of an attack that hit: {first, second} booleans. */
  static _dualHits(message, attack, roller) {
    const imprint = (data) => data?.flags?.starwarsffg?.dualPurpose ?? roller?.items?.get?.(data?._id)?.flags?.starwarsffg?.dualPurpose ?? null;
    const out = new Set();
    if (attack?.hit && attack.item?.type === "weapon") out.add(imprint(attack.item));
    if (TwoWeapon.of(message) && TwoWeapon.secondHits(message) > 0) out.add(imprint(TwoWeapon.of(message).data));
    return { first: out.has("first"), second: out.has("second") };
  }

  /* ---------- Custom Arsenal ---------- */

  static async _pickArsenal(actor, say) {
    const record = actor.flags?.starwarsffg?.customArsenal;
    const current = record?.session === sessionId() ? record.ids ?? [] : [];
    if (current.length) {
      const text = t("Errors.ArsenalPicked");
      if (!game.user.isGM) return ui.notifications.warn(text);
      if (!(await confirm(NAME.arsenal, `${text} ${t("Anyway")}`))) return;
    }
    const weapons = actor.items.filter((item) => item.type === "weapon");
    if (!weapons.length) return ui.notifications.warn(t("Errors.NoWeapons"));
    // last session's weapons are ticked
    const before = current.length ? current : record?.ids ?? [];
    const picked = await askChoices({ title: NAME.arsenal, hint: t("Ask.Arsenal", { count: ARSENAL_SIZE }), choices: weapons.map((item) => ({ value: item.id, label: item.name, checked: before.includes(item.id) })), max: ARSENAL_SIZE });
    if (!picked?.values?.length) return;
    await actor.update({ "flags.starwarsffg.customArsenal": { session: sessionId(), ids: picked.values } });
    return say(t("Done.Arsenal", { name: actor.name, weapons: picked.values.map((id) => actor.items.get(id)?.name).filter(Boolean).join(", ") }), "fa-solid fa-toolbox");
  }

  /* ---------- Hunter-Killer Training ---------- */

  /** @param {?string} [talent]  what hid the character, when it is not Hunter-Killer Training (No Witnesses) */
  static async _hide(actor, talent = null) {
    return mark(actor, { key: UMARK.undetected, name: talent ? t("Marker.UndetectedBy", { talent }) : t("Marker.Undetected"), img: "icons/svg/invisible.svg", life: { encounter: true } });
  }

  static async _hunter(actor) {
    const token = tokenOf(actor);
    const foes = token ? tokensNear(token, { side: "enemy", band: "extreme" }) : [];
    const perception = (foe) => {
      const key = skillKeyOf(foe, "Perception");
      const rank = Number(foe.system?.skills?.[key]?.rank) || 0;
      const characteristic = Number(foe.system?.characteristics?.[foe.system?.skills?.[key]?.characteristic ?? "Cunning"]?.value) || 0;
      // more dice first, then more of them upgraded
      return Math.max(rank, characteristic) * 10 + Math.min(rank, characteristic);
    };
    const best = [...new Set([...foes, ...targetsOf(actor)])].sort((a, b) => perception(b.actor) - perception(a.actor))[0];
    if (!best) return ui.notifications.warn(t("Errors.NoFoe"));
    return rollTalentCheck(actor, { key: "ua-hunter", talent: NAME.hunter, skills: ["Stealth"], opposed: { actor: best.actor, skill: "Perception" }, pilot: {}, data: { targetName: best.name } });
  }

  /** Initiative rolled with Stealth while undetected: advantage on the checks of the first turn. */
  static async initiative(actor, skill) {
    if (!this.has(actor, "hunter") || !marker(actor, UMARK.undetected) || normalize(skill) !== "stealth") return null;
    await mark(actor, { key: FMARK.firstTurn, name: t("Marker.FirstTurn"), img: "icons/svg/upgrade.svg", life: { encounter: true } });
    return NAME.hunter;
  }

  /* ---------- Shift Never Ends ---------- */

  static async _shift(actor, say) {
    const again = used(actor, NAME.shift, "session");
    if (again && !(await mayUse(actor, `${NAME.shift} Again`, "encounter"))) return;
    const target = targetsOf(actor)[0];
    const patient = await askText(NAME.shift, t(again ? "Ask.ShiftAgain" : "Ask.Shift"), t("Patient"), target?.name ?? "");
    if (!patient) return;
    const lines = [t("Done.Shift", { name: actor.name, patient })];
    if (again) {
      const paid = await payDestiny(actor);
      lines.push(DestinySession.spentText(paid.side, paid.pool));
    }
    await mark(actor, { key: UMARK.shift, name: `${NAME.shift}: ${patient}`, img: "icons/svg/heal.svg", flags: { patient }, life: { session: true } });
    await stampUse(actor, again ? `${NAME.shift} Again` : NAME.shift, again ? "encounter" : "session");
    return say(lines, "fa-solid fa-user-doctor");
  }

  /* ---------- Been Around The Block: directing Buggsy ---------- */

  static async _direct(actor, allyUuid) {
    if (!(await mayUse(actor, NAME.around, "round"))) return false;
    const ally = await fromUuid(allyUuid).catch(() => null);
    await rollTalentCheck(actor, { key: "ua-direct", talent: NAME.around, skills: ["Coercion"], difficulty: 2, period: "round", pilot: {}, data: { allyUuid, targetName: ally?.name ?? "" } });
    return true;
  }

  /* ---------- Double Agent ---------- */

  static suspicion(actor) {
    return Math.max(0, Math.trunc(Number(actor?.flags?.starwarsffg?.suspicion)) || 0);
  }

  static async _suspicion(actor) {
    const now = this.suspicion(actor);
    const pick = await DialogV2.wait({
      window: { title: NAME.agent, icon: "fa-solid fa-user-secret" },
      classes: ["dialog", "starwarsffg"],
      content: `<p>${escapeHTML(t("Ask.Suspicion", { count: now, max: SUSPICION_EXPOSED }))}</p>`,
      buttons: [
        { action: "more", icon: "fa-solid fa-plus", label: t("SuspicionMore"), default: true },
        ...(now > 0 ? [{ action: "less", icon: "fa-solid fa-minus", label: t("SuspicionLess") }] : []),
      ],
      rejectClose: false,
    });
    if (!["more", "less"].includes(pick)) return;
    const after = Math.max(0, now + (pick === "more" ? 1 : -1));
    await actor.update({ "flags.starwarsffg.suspicion": after });
    const lines = [t("Done.Suspicion", { name: actor.name, count: after, max: SUSPICION_EXPOSED })];
    if (after >= SUSPICION_EXPOSED) lines.push(t("Done.Exposed", { name: actor.name }));
    else if (after >= SUSPICION_WATCHED && now < SUSPICION_WATCHED) lines.push(t("Done.Watched"));
    // her secret: only the GM and her own player read it
    const whisper = game.users.filter((user) => user.isGM || actor.testUserPermission(user, "OWNER")).map((user) => user.id);
    return postLines(lines, { ...speakerOf(actor), whisperLike: { whisper }, icon: "fa-solid fa-user-secret" });
  }

  /* ---------- Swing 'Em Right Round ---------- */

  /** The bodies an actor swings: improvised weapons made by the ability. */
  static _swung(actor) {
    return (actor?.items ?? []).filter((item) => item.type === "weapon" && item.flags?.starwarsffg?.swung);
  }

  /** Athletics or Coordination: the grabbed one's choice, so the GM is asked when one is not plainly better. */
  static async _resists(foe) {
    const pick = await DialogV2.wait({
      window: { title: NAME.swing },
      content: `<p>${escapeHTML(t("Ask.Resists", { name: foe.name }))}</p>`,
      buttons: ["Athletics", "Coordination"].map((skill, index) => ({ action: skill, label: game.i18n.localize(CONFIG.FFG?.skills?.[skill]?.label ?? skill), default: index === 0 })),
      rejectClose: false,
    });
    return ["Athletics", "Coordination"].includes(pick) ? pick : null;
  }

  /** Put a body in his hands. `alive`: grabbed, so held and hurt by every swing. */
  static async _swing(actor, foe, name, { alive = false } = {}) {
    const { default: ImprovisedWeapons } = await import("./improvised-weapons.js");
    const token = tokenOf(foe);
    const large = (Number(CreatureSize.recorded(foe)) || Math.max(Number(token?.document?.width) || 1, Number(token?.document?.height) || 1)) >= 2;
    const data = await ImprovisedWeapons.weaponData(large ? "large" : "medium", { name: t("SwungName", { name }) });
    foundry.utils.setProperty(data, "flags.starwarsffg.swung", { victim: alive ? foe.uuid : null, body: alive ? null : foe.uuid, name });
    await actor.createEmbeddedDocuments("Item", [data]);
    if (alive) {
      await mark(foe, { key: UMARK.grabbed, name: t("Marker.Grabbed", { name: actor.name }), img: "icons/svg/net.svg", flags: { holder: actor.uuid }, life: { encounter: true } });
      await mark(foe, { statusId: STATUS.immobilized, life: { encounter: true } });
    }
    return large;
  }

  /** @returns {Promise<string>} who was let go */
  static async _release(actor, weapon) {
    const record = weapon.flags.starwarsffg.swung;
    const victim = record.victim ? await fromUuid(record.victim).catch(() => null) : null;
    await weapon.delete();
    if (victim) await this._free(victim);
    return record.name ?? victim?.name ?? "";
  }

  static async _free(victim) {
    await applyToTargetActor(victim, { type: "remove-marker", key: UMARK.grabbed });
    await applyToTargetActor(victim, { type: "remove-status", statusId: STATUS.immobilized });
  }

  /* -------------------------------------------- */
  /*  A check's Apply button                      */
  /* -------------------------------------------- */

  static async apply(_message, actor, flag, ffg) {
    const success = Math.max(0, Number(ffg.success) || 0);
    const target = flag.targetUuid ? await fromUuid(flag.targetUuid).catch(() => null) : null;
    switch (String(flag.key).replace(/^ua-/, "")) {
      case "mother": {
        if (!target?.actor) return null;
        const count = involuntaryStrain(target.actor, 1 + success).amount;
        const track = await chargeStrain(target.actor, count);
        return { lines: [t(track === "wounds" ? "Done.MotherWounds" : "Done.Mother", { name: target.name, count })] };
      }
      case "direct": {
        const ally = await fromUuid(flag.allyUuid ?? "").catch(() => null);
        if (!ally) return null;
        return { lines: [t("Done.Direct", { name: ally.name, count: await recover(ally, "strain", success) })] };
      }
      case "hunter":
        await this._hide(actor);
        return { lines: [t("Done.Undetected", { name: actor.name })] };
      case "grab": {
        if (!target?.actor) return null;
        const large = await this._swing(actor, target.actor, target.name, { alive: true });
        return { lines: [t(large ? "Done.GrabLarge" : "Done.Grab", { name: actor.name, target: target.name })] };
      }
      case "break": {
        const holder = await fromUuid(marker(actor, UMARK.grabbed)?.flags?.starwarsffg?.holder ?? "").catch(() => null);
        await this._free(actor);
        // the weapon is his: a player's own, or the GM's to take out of his hands
        const weapon = holder?.items?.find((item) => item.flags?.starwarsffg?.swung?.victim === actor.uuid);
        if (weapon?.isOwner) await weapon.delete();
        return { lines: [t("Done.Broke", { name: actor.name, holder: holder?.name ?? "" })] };
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  After Apply Damage                          */
  /* -------------------------------------------- */

  static damageRows(_message, { attacker, target, applied, pool }) {
    const actor = target?.actor;
    const rows = [];
    if (!this.enabled || !attacker || !actor || !tookDown(actor, applied, pool)) return rows;
    const down = { targetUuid: actor.uuid, targetName: target.name };
    if (has(attacker, "swing") && actor.type !== "vehicle") rows.push({ reaction: "ua-swing", actorUuid: attacker.uuid, label: t("Card.Swing", { name: attacker.name, target: target.name }), ...down });
    if (has(attacker, "swing") || has(attacker, "boss")) {
      const foe = target.object ?? target;
      for (const helper of holders("around")) {
        const token = tokenOf(helper);
        // "an enemy within Medium range of Godfrey"
        if (!token || !foe?.document || !within(RangeBands.measure(token, foe)?.band, "medium") || used(token.actor, NAME.around, "round")) continue;
        rows.push({ reaction: "ua-direct", actorUuid: token.actor.uuid, label: t("Card.Direct", { name: token.name, ally: attacker.name }), allyUuid: attacker.uuid });
      }
    }
    if (hasAbility(attacker, "Blood Drain") && !TalentAutomation.isDroid(actor)) rows.push({ reaction: "ua-drain", actorUuid: attacker.uuid, label: t("Card.Drain", { name: attacker.name, target: target.name }), ...down });
    return rows;
  }

  /** @returns {Promise<string[]|false>} the lines to post, or false when nothing was done */
  static async react(row, actor) {
    const foe = row.targetUuid ? await fromUuid(row.targetUuid).catch(() => null) : null;
    switch (String(row.reaction).replace(/^ua-/, "")) {
      case "swing": {
        if (!foe) return false;
        const track = await chargeStrain(actor, 2);
        const large = await this._swing(actor, foe, row.targetName);
        return [t(large ? "Done.SwingLarge" : "Done.Swing", { name: actor.name, target: row.targetName, track: game.i18n.localize(track === "wounds" ? "SWFFG.Wounds" : "SWFFG.Strain") })];
      }
      case "direct":
        return (await this._direct(actor, row.allyUuid)) ? [] : false;
      case "drain": {
        const line = await PcForms.drain(actor, foe, row.targetName);
        return line ? [line] : false;
      }
      case "bounty":
      case "missed":
        return PcForms.sessionReact(String(row.reaction).replace(/^ua-/, ""), actor);
      case "auraWounds":
        return [t("Done.AuraWounds", { name: actor.name, count: await recover(actor, "wounds", 2) })];
      case "auraStrain":
        return [t("Done.AuraStrain", { name: actor.name, count: await recover(actor, "strain", 3) })];
    }
    return false;
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  static spendOptions(message, { attack, roller, history = [] }) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const add = (id, name, costs, extra = {}, data = {}) =>
      out.push({ id: `talent-ua-${id}`, group: "talent", title: t(`Spend.${name}.Title`, data), description: t(`Spend.${name}.Description`, data), costs, automation: null, ...extra });

    const imprint = has(roller, "dual") ? this._dualHits(message, attack, roller) : {};
    if (imprint.first) {
      const max = rankOf(roller, "Ranged: Light") || rankOf(roller, "Ranged-Light");
      if (max > 0) add("dual-bleed", "DualBleed", { advantage: 1 }, { max, target: "target", automation: { type: "strain", delta: 1 } }, { max });
    }
    if (imprint.second) {
      // twice per round, over however many attacks
      const left = 2 - this._sapped(roller) + history.filter((id) => id === "talent-ua-dual-sap").length;
      if (left > 0) add("dual-sap", "DualSap", { advantage: 1 }, { max: Math.min(2, left), target: "self", automation: { type: "ua-sap" } });
    }
    if (has(roller, "hardware")) {
      add("hardware-strain", "HardwareStrain", { threat: 1 }, { target: "self", automation: { type: "ua-hardware", track: "strain" } });
      add("hardware-wound", "HardwareWound", { threat: 1 }, { target: "self", automation: { type: "ua-hardware", track: "wounds" } });
    }
    if (has(roller, "tech") && (!used(roller, NAME.tech, "session") || history.includes("talent-ua-malfunction"))) {
      add("malfunction", "Malfunction", { despair: 1 }, { max: 1, target: "self", automation: { type: "ua-malfunction" } });
    }
    const check = message.flags?.starwarsffg?.talentAction;
    const success = Number(message.rolls?.find?.((roll) => roll?.ffg)?.ffg?.success) > 0;
    if (check?.key === "ua-mother" && check.targetUuid) add("mother", "Mother", { advantage: 2, triumph: 1 }, { max: 1, automation: { type: "ua-disorient", targetUuid: check.targetUuid } }, { name: check.targetName ?? "" });
    if (check?.key === "ua-direct" && success) add("direct", "Direct", { advantage: 3, triumph: 1 }, { max: 1, automation: { type: "ua-narrative", key: "DirectManeuver", name: check.targetName ?? "" } }, { name: check.targetName ?? "" });
    if (check?.key === "ua-grab") add("grab", "Grab", { advantage: 3, triumph: 1 }, { max: 1, automation: { type: "ua-narrative", key: "GrabAction", name: roller.name } });
    return out;
  }

  static _roundKey() {
    const combat = activeCombat();
    return combat ? `${combat.id}:${combat.round}` : null;
  }

  static _sapped(actor) {
    const record = actor?.flags?.starwarsffg?.dualSap;
    const round = this._roundKey();
    return round && record?.round === round ? Math.max(0, Number(record.count) || 0) : 0;
  }

  static async automate(_message, automation, target, roller) {
    if (!roller) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoRoller"));
    switch (automation.type) {
      case "ua-sap": {
        const count = await recover(roller, "strain", 2);
        const round = this._roundKey();
        if (round && roller.isOwner) await roller.update({ "flags.starwarsffg.dualSap": { round, count: this._sapped(roller) + 1 } });
        return { summary: t("Done.Sap", { name: roller.name, count }) };
      }
      case "ua-hardware": {
        const track = automation.track === "wounds" ? "wounds" : await chargeStrain(roller, 1);
        if (automation.track === "wounds") await applyToTargetActor(roller, { type: "damage", path: "system.stats.wounds.value", delta: 1 });
        return { summary: t(track === "wounds" ? "Done.HardwareWound" : "Done.HardwareStrain", { name: roller.name }) };
      }
      case "ua-malfunction":
        await stampUse(roller, NAME.tech, "session");
        return { summary: t("Done.Malfunction", { name: roller.name }) };
      case "ua-disorient": {
        const token = await fromUuid(automation.targetUuid).catch(() => null);
        if (!token?.actor) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoTarget"));
        await mark(token.actor, { statusId: STATUS.disoriented, life: { rounds: 2 } });
        return { summary: t("Done.Disorient", { name: token.name }) };
      }
      case "ua-narrative":
        return { summary: t(`Done.${automation.key}`, { name: automation.name }) };
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Fear: Magical Imbalance                     */
  /* -------------------------------------------- */

  /** The characters whose fear checks Magical Imbalance backs, for the Fear Check window. */
  static fearSources() {
    return this.enabled ? holders("imbalance").map((actor) => ({ uuid: (tokenOf(actor)?.actor ?? actor).uuid, name: actor.name, upgrades: Math.ceil(rankOf(actor, "Coercion") / 2) })) : [];
  }

  /**
   * A failed fear check against such a character: an Antique, or someone with cybernetics, is struck by Ion once.
   * @returns {Promise<?string>}
   */
  static async fearFailed(actor, sourceUuid, cardId, { again = false } = {}) {
    const source = this.enabled && sourceUuid ? await fromUuid(sourceUuid).catch(() => null) : null;
    if (!source || !has(source, "imbalance")) return null;
    const { default: IonRules } = await import("./ion.js");
    const cybernetics = (actor.items ?? []).filter((item) => item.flags?.starwarsffg?.config?.countsAsCybernetic && item.system?.equippable?.equipped);
    const antique = IonRules.isAntique(actor);
    if (!antique && !cybernetics.length) return null;
    const items = IonRules.candidates(actor);
    const message = game.messages.get(cardId) ?? null;
    // a rerolled check that failed before as well brings no second Critical Injury
    if (antique && message && game.user.isGM && !again) await IonRules._antiqueCrit(message, actor, "roll");
    if (items.length) {
      const roll = await new Roll(`1d${items.length}`).evaluate();
      await IonRules.strike(actor, items[roll.total - 1], { roll, sourceMessage: message, weaponName: NAME.imbalance, targetName: actor.name });
    }
    return t("Done.FearIon", { name: actor.name });
  }

}
