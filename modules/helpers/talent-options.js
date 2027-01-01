/**
 * Talent options in the roll dialog (part of Talent Automation, helpers/talent-automation.js): talents a
 * character chooses to use as it makes a check, mostly for strain. Each is a tick box, or a number box
 * for the talents that take strain up to their ranks. Ticking one changes the dice at once (and
 * unticking takes back exactly what it added); the strain is charged, and a once-per-round/encounter
 * talent marked used (the Talent Use Tracking stamp), when the check is rolled.
 *
 *   Martial Grace            Brawl attack: 2 strain, +Coordination ranks damage (once per round)
 *   Martial Prowess          Melee attack with Athletics, Ranged with Coordination: 2 strain (once per round);
 *                            it still counts as the original attack, and a two-weapon attack pays for each weapon it
 *                            is used on (helpers/martial-prowess.js)
 *   Hidden Fangs             weapon attack with Skulduggery, the weapon's characteristic kept: 2 strain
 *   Cunning Persona          Charm with Cunning: 2 strain
 *   Merciful Shot            Ranged (Light / Heavy) attack: 2 strain, the damage is strain (Stun Damage),
 *                            +2 boost with a Stun Damage or Stun Setting weapon
 *   Intimidating             Coercion: strain up to ranks, the difficulty downgraded as often (only while
 *                            there is a challenge die to downgrade)
 *   Master of Shadows        Stealth / Skulduggery: 2 strain, 1 difficulty less (once per round)
 *   Enough to Get By         any check: 2 strain, boost = Knowledge (Science) ranks (once per encounter)
 *   Steady Nerves (Improved) any check: strain up to Steady Nerves ranks, the difficulty decreased or
 *                            downgraded as often, never below Average (once per encounter)
 *   Sidearm Diplomacy        social check while carrying a weapon: difficulty upgraded once, + successes
 *                            equal to ranks (once per encounter)
 *   Exceed Specifications    a check with an item: +1 boost; the GM may spend 2 threat on Spend Results to
 *                            damage the item one step, or a despair to make it unusable
 *   Surgeon (Improved)       Medicine: strain up to Surgeon ranks, removing setback or adding boost
 *
 * Tier A of the compendium survey adds the options of helpers/talent-checks.js (characteristic and skill
 * swaps, the "Master" talents, dice for strain or a Destiny Point). An option may cost a Destiny Point
 * (`destiny`, paid when the check is rolled), pick a skill or characteristic from a list (`modes` on a
 * swap), or change the result after the roll (`after`: Raise the Stakes, Showboat).
 *
 * The damage and Stun Damage go on the roll as Attack Boosts (helpers/attack-boosts.js), so the card,
 * Apply Damage and Apply Blast follow. A pool sent to a player keeps the choices made by its sender:
 * they are shown, and charged when the player rolls it.
 */
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import { workingAttachments } from "./working-attachments.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { strainTrack } from "./status-effects.js";
import { skillKeyIn } from "./skill-keys.js";
import { escapeHTML } from "./html.js";
import TalentChecks from "./talent-checks.js";
import TalentAttacks from "./talent-attacks.js";
import TalentTactics from "./talent-tactics.js";
import DestinySession from "./destiny-session.js";
import CharacteristicAbilities from "./characteristic-abilities.js";
import PcAbilities from "./pc-abilities.js";
import TalentMystic from "./talent-mystic.js";
import TalentSpy from "./talent-spy.js";
import TalentSwashbuckler from "./talent-swashbuckler.js";
import TalentMisc from "./talent-misc.js";
import TalentVeterans from "./talent-veterans.js";
import TalentSeeker from "./talent-seeker.js";
import TalentUpgrades from "./talent-upgrades.js";
import Traits from "./traits.js";
import GearRules from "./gear-rules.js";
import Substances from "./substances.js";
import CrewActions from "./crew-actions.js";
import TextTalents from "./text-talents.js";
import PopoutEditor from "../popout-editor.js";
import ForceChecks from "./force-checks.js";
import ForceEffects from "./force-effects.js";
import ForceTalents from "./force-talents.js";
import ConditionalEffects from "./conditional-effects.js";
import MartialProwess, { MARTIAL_PROWESS, MARTIAL_PROWESS_STRAIN } from "./martial-prowess.js";
import TwoWeapon from "./two-weapon.js";
import Holsters from "./holsters.js";
import { payDestiny, targetsOf } from "./talent-combat.js";
import CheckOutcome from "../dice/check-outcome.js";

const FIELDS = ["proficiency", "ability", "challenge", "difficulty", "boost", "setback", "remsetback", "success", "failure", "advantage", "threat", "triumph", "despair", "light", "dark"];
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const ITEM_STEPS = ["None", "Minor", "Moderate", "Major"];

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const slug = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const t = (key, data) => (data ? game.i18n.format(`SWFFG.TalentOptions.${key}`, data) : game.i18n.localize(`SWFFG.TalentOptions.${key}`));

/**
 * Force dice options add to a check: `force` lets the free dice join it (however many talents say so, they are the same
 * dice), `forceMore` raises the Force Rating for it. Counted together, on whatever pool the dialog now has.
 */
function settleForce(app) {
  const pool = app?.dicePool;
  if (!pool) return;
  const count = (value) => Math.max(0, Number(typeof value === "function" ? value() : value) || 0);
  const given = app._forceGiven?.pool === pool ? app._forceGiven.count : 0;
  const base = Math.max(0, count(pool.force) - given);
  let join = 0;
  let more = 0;
  for (const key of Object.keys(app._talentChoices ?? {})) {
    const option = app._talentOptionList?.find((entry) => entry.key === key);
    join = Math.max(join, count(option?.force));
    more += count(option?.forceMore);
  }
  const wanted = Math.max(base, join);
  const total = wanted ? wanted + more : 0;
  if (!total && !given) return;
  pool.force = total;
  app._forceGiven = { pool, count: total - base };
}

/** The actor making the check in a roll dialog. */
function rollerOf(app) {
  const document = app?.roll?.data?.document;
  if (document instanceof Actor) return document;
  return app?.roll?.item?.parent instanceof Actor ? app.roll.item.parent : null;
}

/** The key of the skill a roll dialog opened with (before any swap). */
export function baseSkillOf(app, actor) {
  const skills = actor?.system?.skills ?? {};
  const base = app?.profile?.baseSkillKey;
  if (base && skills[base]) return base;
  const item = app?.roll?.item;
  if (["weapon", "shipweapon"].includes(item?.type)) {
    const key = skillKeyIn(skills, item.system?.skill?.value ?? item.system?.skill);
    if (key) return key;
  }
  const name = app?.roll?.skillName;
  if (!name) return null;
  const wanted = game.i18n.localize(name);
  for (const [key, skill] of Object.entries(skills)) {
    if (key === name || skill?.label === name || (skill?.label && game.i18n.localize(skill.label) === wanted)) return key;
  }
  return skillKeyIn(skills, name);
}

/** Ranks the actor has in a skill, by name. */
function skillRank(actor, name) {
  const skills = actor?.system?.skills ?? {};
  return Math.max(0, Number(skills[skillKeyIn(skills, name) ?? name]?.rank) || 0);
}

/** Whether a weapon (or its attachments) has a quality, by name. */
function hasQuality(item, ...names) {
  // with the special ammo loaded in it (integrations/special-ammo.js)
  item = game.ffg?.SpecialAmmo?.withAmmo(item) ?? item;
  const wanted = names.map(normalize);
  const mods = [...(item?.system?.itemmodifier ?? [])];
  for (const attachment of workingAttachments(item)) {
    for (const mod of attachment?.system?.itemmodifier ?? []) if (mod?.system?.active) mods.push(mod);
  }
  return mods.some((mod) => wanted.includes(normalize(String(mod?.name ?? "").replace(/\s*\d+\s*$/, ""))));
}

/** Take a difficulty die away while the check stays at least Average. */
function decrease(pool) {
  if (pool.difficulty > 0 && pool.difficulty + pool.challenge > 2) pool.difficulty -= 1;
}

/** Downgrade the difficulty once: a challenge die to a difficulty die. With none there is nothing to downgrade. */
function downgrade(pool) {
  if (pool.challenge > 0) {
    pool.challenge -= 1;
    pool.difficulty += 1;
  }
}

export default class TalentOptions {
  /** @returns {boolean} whether Talent Automation is on */
  static get enabled() {
    return TalentAutomation.enabled;
  }

  /**
   * The options a check offers, from the roller's talents and what is being rolled.
   * @param {RollBuilderFFG} app
   * @returns {object[]}
   */
  static optionsFor(app) {
    const actor = rollerOf(app);
    if (!actor || !["character", "nemesis", "rival", "minion"].includes(actor.type)) return [];
    const item = app.roll?.item;
    const weapon = item?.type === "weapon" ? item : null;
    const skill = baseSkillOf(app, actor);
    const kind = normalize(skill);
    const ranks = (name) => talentRanks(actor, name);
    const options = [];
    const add = (option) => options.push({ strain: 0, kind: "check", period: null, actorUuid: actor.uuid, ...option });
    // modifiers that count only sometimes, whatever the table tools say (helpers/conditional-effects.js)
    ConditionalEffects.options({ app, actor, skill, add: (option) => add({ ...option, prefix: true }) });
    if (!(this.enabled || ForceEffects.enabled)) return options;
    const powers = () => ForceChecks.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // Force powers' dice and effects have a toggle of their own (helpers/force-checks.js)
    if (!this.enabled) {
      powers();
      return options;
    }
    // minions have no talents: only what the character they are checking may do to the check (False Trail), and
    // what an ability has left on them (Poor Standing)
    if (actor.type === "minion") {
      TalentSpy.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
      TalentSeeker.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
      powers();
      return options;
    }

    if (weapon && kind === "brawl" && ranks("Martial Grace") > 0) {
      const damage = skillRank(actor, "Coordination");
      add({ key: "martialGrace", talent: "Martial Grace", label: t("MartialGrace", { damage }), strain: 2, period: "round", damage });
    }
    if (weapon && app.profile?.rebuild && ranks("Martial Prowess") > 0) add(this._martialProwess(app, actor, weapon));
    if (weapon && app.profile?.rebuild && ["brawl", "melee", "lightsaber", "rangedlight", "rangedheavy"].includes(kind) && ranks("Hidden Fangs") > 0) {
      const target = skillKeyIn(actor.system?.skills ?? {}, "Skulduggery");
      // "combined with the required characteristic": the weapon's own characteristic stays
      const characteristic = app._profileSelection?.characteristic || actor.system?.skills?.[skill]?.characteristic || null;
      if (target) add({ key: "hiddenFangs", talent: "Hidden Fangs", label: t("HiddenFangs"), strain: 2, swap: { skill: target, characteristic } });
    }
    if (kind === "charm" && app.profile?.rebuild && ranks("Cunning Persona") > 0) {
      add({ key: "cunningPersona", talent: "Cunning Persona", label: t("CunningPersona"), strain: 2, swap: { skill: skill, characteristic: "Cunning" } });
    }
    if (weapon && ["rangedlight", "rangedheavy"].includes(kind) && ranks("Merciful Shot") > 0) {
      const stun = hasQuality(weapon, "Stun Damage", "Stun Setting");
      add({ key: "mercifulShot", talent: "Merciful Shot", label: t(stun ? "MercifulShotStun" : "MercifulShot"), strain: 2, stunDamage: true, apply: (pool) => stun && (pool.boost += 2) });
    }
    if (kind === "coercion" && ranks("Intimidating") > 0) {
      // only as many as there are challenge dice to downgrade
      add({ key: "intimidating", talent: "Intimidating", label: t("Intimidating"), kind: "count", max: ranks("Intimidating"), strainPer: 1, limit: (pool) => pool.challenge, apply: (pool, count) => {
        for (let i = 0; i < count; i++) downgrade(pool);
      } });
    }
    if (["stealth", "skulduggery"].includes(kind) && ranks("Master of Shadows") > 0) {
      add({ key: "masterOfShadows", talent: "Master of Shadows", label: t("MasterOfShadows"), strain: 2, period: "round", apply: (pool) => pool.difficulty > 0 && (pool.difficulty -= 1) });
    }
    if (ranks("Enough to Get By") > 0) {
      const boost = skillRank(actor, "Knowledge (Science)");
      if (boost > 0) add({ key: "enoughToGetBy", talent: "Enough to Get By", label: t("EnoughToGetBy", { count: boost }), strain: 2, period: "encounter", apply: (pool) => (pool.boost += boost) });
    }
    if (ranks("Steady Nerves (Improved)") > 0 && ranks("Steady Nerves") > 0) {
      add({ key: "steadyNerves", talent: "Steady Nerves (Improved)", label: t("SteadyNerves"), kind: "count", max: ranks("Steady Nerves"), strainPer: 1, period: "encounter",
        modes: [{ value: "decrease", label: t("Mode.Decrease") }, { value: "downgrade", label: t("Mode.Downgrade") }],
        apply: (pool, count, mode) => {
          for (let i = 0; i < count; i++) {
            if (mode === "downgrade") {
              if (pool.challenge > 0 && pool.difficulty + pool.challenge >= 2) {
                pool.challenge -= 1;
                pool.difficulty += 1;
              }
            } else decrease(pool);
          }
        } });
    }
    const carriesWeapon = actor.items.some((owned) => owned.type === "weapon");
    if (SOCIAL.includes(kind) && carriesWeapon && ranks("Sidearm Diplomacy") > 0) {
      const successes = ranks("Sidearm Diplomacy");
      add({ key: "sidearmDiplomacy", talent: "Sidearm Diplomacy", label: t("SidearmDiplomacy", { count: successes }), period: "encounter", apply: (pool) => {
        pool.upgradeDifficulty(1);
        pool.success += successes;
      } });
    }
    if (item?.documentName === "Item" && item.uuid && ranks("Exceed Specifications") > 0) {
      add({ key: "exceedSpecs", talent: "Exceed Specifications", label: t(ranks("Exceed Specifications (Improved)") > 0 ? "ExceedSpecsImproved" : "ExceedSpecs"), itemUuid: item.uuid, apply: (pool) => {
        // Improved: the ability upgraded once instead of the boost die
        if (ranks("Exceed Specifications (Improved)") > 0) pool.upgrade(1);
        else pool.boost += 1;
      } });
    }
    if (kind === "medicine" && ranks("Surgeon (Improved)") > 0 && ranks("Surgeon") > 0) {
      add({ key: "surgeonImproved", talent: "Surgeon (Improved)", label: t("SurgeonImproved"), kind: "count", max: ranks("Surgeon"), strainPer: 1,
        modes: [{ value: "setback", label: t("Mode.RemoveSetback") }, { value: "boost", label: t("Mode.AddBoost") }],
        apply: (pool, count, mode) => {
          if (mode === "boost") pool.boost += count;
          else pool.setback = Math.max(0, pool.setback - count);
        } });
    }
    TalentChecks.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // tier B: Temple Training, Stunning Blow, Hunter, Sarlacc Sweep (helpers/talent-attacks.js)
    TalentAttacks.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // tier C: Valuable Facts' triumph, while an ally's marker lasts (helpers/talent-tactics.js)
    TalentTactics.options({ actor, skill, add: (option) => add({ ...option, prefix: true }) });
    // the player characters' unique abilities and Brawn's special ability (helpers/pc-abilities.js,
    // characteristic-abilities.js); some show only while the check uses a certain characteristic (`visible`)
    PcAbilities.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    CharacteristicAbilities.options({ app, actor, skill, add: (option) => add({ ...option, prefix: true }) });
    // the Mystic folios' talents (helpers/talent-mystic.js)
    TalentMystic.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // the Spy talents (helpers/talent-spy.js), also False Trail on somebody the roller is checking
    TalentSpy.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // Devil May Care (helpers/talent-swashbuckler.js)
    TalentSwashbuckler.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // Congenial, Greased Palms, ...They Can't Refuse, Loom (helpers/talent-misc.js)
    TalentMisc.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // Crippling Blow, Clanker Killer, Exhaust Port (helpers/talent-veterans.js)
    TalentVeterans.options({ app, actor, item, add: (option) => add({ ...option, prefix: true }) });
    // Marked for Death (Improved) on the roller, Animal Companion, Cloaked in the Force (helpers/talent-seeker.js)
    TalentSeeker.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    TalentUpgrades.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // Plot Course (helpers/crew-actions.js)
    CrewActions.options({ app, item, add: (option) => add({ ...option, prefix: true }) });
    // the drugs the character is under, Neutralizer (helpers/substances.js)
    Substances.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // Tibanna-Jacked, Dual-Phase, a med-aid patch (helpers/gear-rules.js)
    GearRules.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // weapons hidden in the target's armour (helpers/holsters.js)
    Holsters.options({ actor, targets: targetsOf(actor), skill, add: (option) => add({ ...option, prefix: true }) });
    // whatever the text of a talent, trait or worn gear nothing else automates offers (helpers/text-talents.js)
    Traits.options({ actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    TextTalents.options({ actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    // Force powers combined with the check, and the talents that let Force dice join it (helpers/force-talents.js)
    powers();
    ForceTalents.options({ app, actor, item, skill, add: (option) => add({ ...option, prefix: true }) });
    return options;
  }

  /**
   * Martial Prowess, for the weapon and a two-weapon check's second one, whichever it does something for. What it says
   * and costs follow the second weapon picked.
   */
  static _martialProwess(app, actor, weapon) {
    const second = () => (app._twoWeapon && !app._twoWeapon.locked ? actor.items.get(app._twoWeapon.id) ?? null : null);
    const uses = () => [weapon, second()].map((item) => ({ item, skill: MartialProwess.target(actor, item) })).filter((use) => use.skill);
    const strain = () => uses().filter(({ item }) => !PcAbilities.inArsenal(actor, item)).length * MARTIAL_PROWESS_STRAIN;
    const label = () => {
      const used = uses();
      const other = second();
      const cost = strain();
      const skill = [...new Set(used.map((use) => this._skillLabel(actor, use.skill)))].join(" / ");
      const parts = [t(cost ? "MartialProwess" : "MartialProwessFree", { strain: cost, skill })];
      if (other) parts.push(t(used.length > 1 ? "MartialProwessOnBoth" : used[0]?.item === other ? "MartialProwessOnSecond" : "MartialProwessOnPrimary"));
      parts.push(t("MartialProwessCounts", { skill: [...new Set(used.map((use) => this._skillLabel(actor, skillKeyIn(actor.system?.skills ?? {}, use.item.system?.skill?.value ?? use.item.system?.skill))))].join(" / ") }));
      return parts.join(" ");
    };
    return { key: MARTIAL_PROWESS, talent: "Martial Prowess", label, strain, period: "round", visible: () => uses().length > 0,
      swap: () => ({ skill: MartialProwess.target(actor, weapon), characteristic: null }) };
  }

  static _skillLabel(actor, key) {
    const label = actor?.system?.skills?.[key]?.label;
    return label ? game.i18n.localize(label) : key;
  }

  /** Whether a limited option was already used this period (Talent Use Tracking). */
  static _used(actor, option) {
    if (!option.period || !TalentUses.enabled) return false;
    // an option may be somebody else's (Menacing Stare against the roller)
    if (option.actorUuid && option.actorUuid !== actor?.uuid) actor = fromUuidSync(option.actorUuid, { strict: false }) ?? actor;
    return TalentUses.used(actor, slug(option.talent), option.period);
  }

  /** Strain an option costs at this count. */
  static _strain(option, count) {
    if (option.kind !== "count") return (typeof option.strain === "function" ? option.strain() : option.strain) ?? 0;
    return count > 0 ? count * (option.strainPer ?? 1) + (option.strainFlat ?? 0) : 0;
  }

  /** An option's label; tier-A labels leave the talent's name to be put in front of them. */
  static _labelHTML(option) {
    const label = typeof option.label === "function" ? option.label() : option.label;
    return option.prefix ? `<span${option.tooltip ? ` data-tooltip="${escapeHTML(option.tooltip)}"` : ""}><strong>${escapeHTML(option.talent)}:</strong> ${option.symbols ? PopoutEditor.replaceDiceSymbols(escapeHTML(label)) : escapeHTML(label)}</span>` : escapeHTML(label);
  }

  /** The skill / characteristic pair a swap option points the dialog at (some pick it from a list). */
  static _swapOf(option, mode) {
    return typeof option.swap === "function" ? option.swap(mode ?? option.modes?.[0]?.value ?? null) : option.swap;
  }

  /* -------------------------------------------- */
  /*  The dialog                                  */
  /* -------------------------------------------- */

  /**
   * The Talents panel above the dice. Its state lives on the dialog (`app._talentChoices`), so a
   * re-render draws it back as it was.
   * @param {RollBuilderFFG} app
   * @param {jQuery|HTMLElement} html
   */
  static decorateRollBuilder(app, html) {
    const root = html?.[0] ?? html;
    const anchor = root?.querySelector?.(".dice-pool-dialog .dice-pool");
    if (!anchor || root.querySelector(".ffg-talent-options")) return;
    app._talentChoices ??= {};

    // a pool sent by someone else: their choices are already in it
    if (app._talentSent?.length) {
      const panel = document.createElement("div");
      panel.className = "ffg-quality-panel ffg-talent-options";
      panel.innerHTML = app._talentSent
        .map((choice) => `<div class="ffg-quality-line"><i class="fa-solid fa-star"></i><span>${escapeHTML(t("Sent", { talent: choice.talent, strain: choice.strain }))}</span></div>`)
        .join("");
      anchor.before(panel);
      return;
    }

    app._talentOptionList ??= this.optionsFor(app);
    const options = app._talentOptionList.filter((option) => !option.visible || option.visible(app));
    if (!options.length) return;
    const actor = rollerOf(app);
    const panel = document.createElement("div");
    panel.className = "ffg-quality-panel ffg-talent-options";
    panel.innerHTML = options
      .map((option) => {
        const choice = app._talentChoices[option.key];
        const used = this._used(actor, option);
        // a GM may use a talent again; a player sees it greyed out
        const blocked = used && !game.user.isGM;
        const note = used ? ` <em>${escapeHTML(t("Used", { period: game.i18n.localize(`SWFFG.TalentUses.Period.${option.period}`) }))}</em>` : "";
        if (option.kind === "count") {
          const modes = option.modes
            ? `<select data-talent-mode="${escapeHTML(option.key)}" ${blocked ? "disabled" : ""}>${option.modes.map((mode) => `<option value="${escapeHTML(mode.value)}" ${(choice?.mode ?? option.modes[0].value) === mode.value ? "selected" : ""}>${escapeHTML(mode.label)}</option>`).join("")}</select>`
            : "";
          return `<label class="ffg-quality-autofire ffg-talent-count">${this._labelHTML(option)} <input type="number" data-talent-count="${escapeHTML(option.key)}" min="0" max="${option.max}" value="${choice?.count ?? 0}" style="width:3.2em;" ${blocked ? "disabled" : ""} /> ${modes}${note}</label>`;
        }
        const picker = option.modes
          ? ` <select data-talent-mode="${escapeHTML(option.key)}" ${blocked ? "disabled" : ""}>${option.modes.map((mode) => `<option value="${escapeHTML(mode.value)}" ${(choice?.mode ?? option.modes[0].value) === mode.value ? "selected" : ""}>${escapeHTML(mode.label)}</option>`).join("")}</select>`
          : "";
        const cost = option.destiny ? ` <em>${escapeHTML(t("DestinyCost"))}</em>` : "";
        return `<label class="ffg-quality-autofire"><input type="checkbox" data-talent-option="${escapeHTML(option.key)}" ${choice ? "checked" : ""} ${blocked ? "disabled" : ""} /> ${this._labelHTML(option)}${picker}${cost}${note}</label>`;
      })
      .join("");
    anchor.before(panel);

    const change = (key, count, mode) => this._set(app, html, key, count, mode);
    for (const input of panel.querySelectorAll("[data-talent-option]")) {
      input.addEventListener("change", (event) => change(input.dataset.talentOption, event.currentTarget.checked ? 1 : 0, panel.querySelector(`[data-talent-mode="${input.dataset.talentOption}"]`)?.value ?? null));
    }
    for (const input of panel.querySelectorAll("[data-talent-count]")) {
      input.addEventListener("change", () => {
        const option = options.find((entry) => entry.key === input.dataset.talentCount);
        const count = Math.clamp(Math.trunc(Number(input.value) || 0), 0, option?.max ?? 0);
        input.value = count;
        change(option.key, count, panel.querySelector(`[data-talent-mode="${option.key}"]`)?.value ?? null);
      });
    }
    for (const select of panel.querySelectorAll("[data-talent-mode]")) {
      select.addEventListener("change", () => {
        const count = app._talentChoices[select.dataset.talentMode]?.count ?? 0;
        if (count) change(select.dataset.talentMode, count, select.value);
      });
    }
  }

  /** Tick, untick or change an option. */
  static _set(app, html, key, count, mode) {
    const option = app._talentOptionList?.find((entry) => entry.key === key);
    if (!option) return;
    const previous = app._talentChoices[key];
    // take back what it did
    if (previous) {
      this._revert(app.dicePool, previous.diff);
      delete app._talentChoices[key];
      settleForce(app);
      if (option.swap && !count) {
        // Martial Prowess is part of how a two-weapon check picks its skill
        if (!(key === MARTIAL_PROWESS && TwoWeapon.replan(app))) this._setProfile(app, previous.before);
        return;
      }
    }
    // a count that can do no more than the pool allows (Intimidating: its challenge dice)
    if (count && option.limit) {
      count = Math.max(0, Math.min(count, Math.trunc(Number(option.limit(app.dicePool))) || 0));
      const input = (html?.[0] ?? html)?.querySelector?.(`[data-talent-count="${key}"]`);
      if (input) input.value = count;
    }
    if (!count) return app._initializeInputs(html);
    // a Destiny Point is paid when the check is rolled; with none in the pool there is nothing to tick
    if (option.destiny && !previous) {
      const empty = DestinySession.emptyReason(DestinySession.side(rollerOf(app)));
      if (empty) {
        ui.notifications.warn(empty);
        const box = (html?.[0] ?? html)?.querySelector?.(`[data-talent-option="${key}"]`);
        if (box) box.checked = false;
        return app._initializeInputs(html);
      }
    }
    // an option may turn a tick down, with the reason
    const refused = option.refuse?.();
    if (refused) {
      ui.notifications.warn(refused);
      const box = (html?.[0] ?? html)?.querySelector?.(`[data-talent-option="${key}"], [data-talent-count="${key}"]`);
      if (box?.type === "checkbox") box.checked = false;
      else if (box) box.value = 0;
      return app._initializeInputs(html);
    }
    const choice = { key, count, mode: mode ?? option.modes?.[0]?.value ?? null, diff: null };
    app._talentChoices[key] = choice;
    if (option.swap) {
      const pair = app._twoWeapon && !app._twoWeapon.locked ? app._twoWeapon : null;
      choice.paired = previous?.paired ?? Boolean(pair);
      let replaced = null;
      // one skill swap at a time: another one ticked is unticked
      for (const other of app._talentOptionList.filter((entry) => entry.swap && entry.key !== key && app._talentChoices[entry.key])) {
        replaced = app._talentChoices[other.key];
        choice.before = replaced.before;
        delete app._talentChoices[other.key];
        const box = (html?.[0] ?? html)?.querySelector?.(`[data-talent-option="${other.key}"]`);
        if (box) box.checked = false;
      }
      if (pair && key === MARTIAL_PROWESS) {
        // it goes on both weapons, so the check is worked out again; the primary weapon alone is what is gone back to
        if (replaced && !replaced.paired) pair.before = replaced.before;
        choice.before = pair.before;
        if (TwoWeapon.replan(app)) return;
      } else if (pair && replaced?.key === MARTIAL_PROWESS) choice.before = TwoWeapon.pair(app);
      choice.before ??= previous?.before ?? { skill: app._profileSelection?.skill ?? null, characteristic: app._profileSelection?.characteristic ?? null };
      // the dialog rebuilds the pool and then calls reapply, which puts the other options back
      this._setProfile(app, this._swapOf(option, choice.mode));
      return;
    }
    choice.diff = this._apply(app.dicePool, option, choice);
    settleForce(app);
    app._initializeInputs(html);
  }

  /** Point the dialog's skill / characteristic dropdowns at a pair and let it rebuild (as TwoWeapon does). */
  static _setProfile(app, selection) {
    const root = app?.element;
    const skill = root?.querySelector(".roll-profile-skill");
    const characteristic = root?.querySelector(".roll-profile-characteristic");
    if (!skill || !characteristic) return false;
    skill.value = selection?.skill ?? "";
    characteristic.value = selection?.characteristic ?? "";
    $(skill).trigger("change");
    return true;
  }

  /** Run an option's dice change on a pool; returns what it changed, field by field. */
  static _apply(pool, option, choice) {
    if (!option.apply) return null;
    const before = Object.fromEntries(FIELDS.map((field) => [field, Number(pool[field]) || 0]));
    option.apply(pool, choice.count, choice.mode);
    const diff = {};
    for (const field of FIELDS) {
      const delta = (Number(pool[field]) || 0) - before[field];
      if (delta) diff[field] = delta;
    }
    return diff;
  }

  static _revert(pool, diff) {
    for (const [field, delta] of Object.entries(diff ?? {})) pool[field] = Math.max(0, (Number(pool[field]) || 0) - delta);
  }

  /** After the dialog rebuilt its pool (a skill swap): put the ticked options' dice back. */
  static reapply(app) {
    // an option the new characteristic no longer allows is taken back, and the panel shows what now applies
    const dynamic = (app?._talentOptionList ?? []).filter((option) => option.visible);
    for (const option of dynamic) if (app._talentChoices?.[option.key] && !option.visible(app)) delete app._talentChoices[option.key];
    for (const choice of Object.values(app?._talentChoices ?? {})) {
      const option = app._talentOptionList?.find((entry) => entry.key === choice.key);
      // a swap's own dice too (Natural Remedy's extra difficulty), on the pool the swap rebuilt
      if (option) choice.diff = this._apply(app.dicePool, option, choice);
    }
    settleForce(app);
    if (dynamic.length && app.element) {
      const html = $(app.element);
      html.find(".ffg-talent-options").remove();
      this.decorateRollBuilder(app, html);
    }
  }

  /** The choices made, as plain data (a sent pool carries them; the roll charges them). */
  static chosen(app) {
    if (app?._talentSent?.length) return app._talentSent;
    return Object.values(app?._talentChoices ?? {})
      .map((choice) => {
        const option = app._talentOptionList?.find((entry) => entry.key === choice.key);
        if (!option) return null;
        return {
          key: option.key,
          talent: option.talent,
          count: choice.count,
          mode: choice.mode,
          strain: this._strain(option, choice.count),
          period: option.period,
          actorUuid: option.actorUuid,
          damage: option.damage ?? 0,
          stunDamage: Boolean(option.stunDamage),
          quality: option.quality ?? null,
          qualityRank: option.qualityPer ? choice.count * option.qualityPer : option.qualityRank ?? 0,
          qualityPer: option.qualityPer ?? 0,
          itemUuid: option.itemUuid ?? null,
          destiny: Boolean(option.destiny),
          after: option.after ?? null,
          consumeMarker: option.consumeMarker ?? null,
          improved: Boolean(option.improved),
          critBonus: Number(option.critBonus) || 0,
          // Power Allocation is paid in wounds; Brawn's special ability uses up one of its uses
          wounds: option.woundsPer ? choice.count * option.woundsPer : 0,
          characteristicUse: option.characteristicUse ?? null,
          // a secret's option says nothing in the chat (Double Agent)
          quiet: Boolean(option.quiet),
          // whatever else the talent's own helper reads back (False Trail)
          data: option.data ?? null,
        };
      })
      .filter(Boolean);
  }

  /** On the receiving side of a sent pool. */
  static fromSent(list) {
    return Array.isArray(list) && list.length ? list.filter((entry) => entry && typeof entry === "object" && entry.talent) : null;
  }

  /* -------------------------------------------- */
  /*  The roll                                    */
  /* -------------------------------------------- */

  /**
   * Martial Grace's damage and Merciful Shot's Stun Damage, merged into the roll's Attack Boosts.
   * @param {RollBuilderFFG} app
   * @param {?object} boosts
   */
  static async withBoosts(app, boosts) {
    const list = this.chosen(app);
    const damage = list.reduce((sum, choice) => sum + (Number(choice.damage) || 0), 0);
    const merciful = list.some((choice) => choice.stunDamage);
    // a quality an option puts on the attack (Rapid Fire's Auto-fire)
    const added = list.filter((choice) => choice.quality);
    if (!damage && !merciful && !added.length) return boosts;
    const { default: AttackBoosts } = await import("./attack-boosts.js");
    const merged = { damage: (boosts?.damage ?? 0) + damage, crit: boosts?.crit ?? 0, qualities: [...(boosts?.qualities ?? [])], note: boosts?.note ?? "" };
    if (merciful && !merged.qualities.some((quality) => normalize(quality.name) === "stundamage")) {
      const found = await AttackBoosts.lookupQuality("Stun Damage");
      merged.qualities.push({ name: "Stun Damage", rank: 0, description: found?.description ?? "", img: found?.img ?? null });
    }
    for (const { quality: name, qualityRank, qualityPer: per } of added) {
      const there = merged.qualities.find((quality) => normalize(quality.name) === normalize(name));
      if (there) {
        // paid for by the rank (Arquebus): on top of what aiming gave
        if (per) there.rank = (Number(there.rank) || 0) + (Number(qualityRank) || 0);
        continue;
      }
      const found = await AttackBoosts.lookupQuality(name);
      merged.qualities.push({ name, rank: Number(qualityRank) || 0, description: found?.description ?? "", img: found?.img ?? null });
    }
    if (!merged.note) merged.note = list.filter((choice) => choice.damage || choice.stunDamage || choice.quality).map((choice) => choice.talent).join(", ");
    return AttackBoosts.normalize(merged);
  }

  /**
   * Extra `flags.starwarsffg` for the rolled message: the item Exceed Specifications pushed, and the skill
   * the check was rolled with (`check`, read by Talent Rerolls, helpers/talent-rerolls.js).
   */
  static messageFlags(app) {
    const out = {};
    const list = this.chosen(app);
    const exceed = list.find((choice) => choice.key === "exceedSpecs" && choice.itemUuid);
    if (exceed) out.exceedSpecs = { itemUuid: exceed.itemUuid };
    // what was ticked, for the spends that depend on it (Merciful Shot (Improved), Sarlacc Sweep: talent-attacks.js)
    if (list.length) out.talentOptions = list.map((choice) => choice.key);
    // whose False Trail was on the check, for its spends (helpers/talent-spy.js)
    Object.assign(out, TalentSpy.messageFlags(list));
    // the Force power whose dice are in the check (helpers/force-checks.js)
    Object.assign(out, ForceChecks.messageFlags(list));
    // Hunter's Critical Injury bonus, for Apply Crit
    const crit = list.filter((choice) => choice.critBonus > 0);
    if (crit.length) out.talentCritBonus = { amount: crit.reduce((sum, choice) => sum + choice.critBonus, 0), from: crit.map((choice) => choice.talent).join(", ") };
    try {
      const actor = rollerOf(app);
      const picked = app?._profileSelection?.skill;
      // a check swapped by Martial Prowess or Shared Memories is still the original attack for the talents that reroll it
      const skill = app?._countsAs || picked || baseSkillOf(app, actor);
      if (skill) out.check = { skill, characteristic: app?._profileSelection?.characteristic || null };
    } catch (err) {
      // a roll with no actor or skill behind it records nothing
    }
    return out;
  }

  /** Once the roll is made: charge the strain, mark limited talents used, and say so. */
  static async afterRoll(app, message) {
    const list = this.chosen(app);
    if (!list.length) return;
    const lines = [];
    for (const choice of list) {
      const actor = choice.actorUuid ? await fromUuid(choice.actorUuid) : null;
      if (!actor) continue;
      if (choice.destiny) {
        try {
          const paid = await payDestiny(actor);
          if (choice.characteristicUse) await CharacteristicAbilities.spend(actor, choice.characteristicUse);
          lines.push(t("PaidDestiny", { name: actor.name, talent: choice.talent }), DestinySession.spentText(paid.side, paid.pool));
        } catch (err) {
          lines.push(t("DestinyFailed", { name: actor.name, talent: choice.talent, error: err?.message ?? "" }));
        }
      }
      if (choice.strain > 0) {
        const track = strainTrack(actor, true);
        if (track) await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: choice.strain });
        lines.push(t(track === "wounds" ? "PaidWounds" : "Paid", { name: actor.name, talent: choice.talent, count: choice.strain }));
      } else if (choice.wounds > 0) {
        await applyToTargetActor(actor, { type: "damage", path: "system.stats.wounds.value", delta: choice.wounds });
        lines.push(t("ChoseWounds", { name: actor.name, talent: choice.talent, count: choice.wounds }));
      } else if (!choice.destiny && !choice.quiet) lines.push(t("UsedTalent", { name: actor.name, talent: choice.talent }));
      // Transmogrify (Improved) did nothing on a roll with pips of both sides, so it is not used up
      const idle = choice.after === "transmogrify" && !TalentChecks.oneSided(message);
      if (choice.period && !idle && TalentUses.enabled && actor.isOwner) {
        const period = TalentUses.period(choice.period);
        if (period) await actor.update({ [`flags.starwarsffg.talentUses.${slug(choice.talent)}`]: period });
      }
      // a marker the option used up (Valuable Facts)
      if (choice.consumeMarker) await applyToTargetActor(actor, { type: "remove-marker", key: choice.consumeMarker });
    }
    // Greased Palms' money and maneuver (helpers/talent-misc.js)
    try {
      lines.push(...(await TalentMisc.afterOptions(message, list.filter((choice) => choice.after !== "cantRefuse"))));
      lines.push(...(await TalentUpgrades.afterOptions(message, list)));
      lines.push(...(await GearRules.afterOptions(list)));
      await Traits.afterOptions(list);
    } catch (err) {
      CONFIG.logger?.warn?.("Talent Automation: could not apply a talent's effect", err);
    }
    await this._post(message, lines);
    // Raise the Stakes, Showboat, ...They Can't Refuse: what the result, now the dice are known, turns into
    const waiting = list.filter((choice) => choice.after && choice.after !== "greasedPalms").map(({ key, after, improved, data, actorUuid }) => ({ key, after, improved, data, actorUuid }));
    if (waiting.length) await CheckOutcome.settle(message, "talentOptions", { chosen: waiting });
  }

  /** Call once at ready. */
  static register() {
    CheckOutcome.define("talentOptions", (data, ctx) => this._afterResult(data, ctx));
  }

  /** The ticked options that depend on the check's result. */
  static async _afterResult({ chosen }, { message, symbolsKept }) {
    const lines = [];
    try {
      // the symbols are still there when only single dice were changed
      if (!symbolsKept) lines.push(...(await TalentChecks.afterEffects(message, chosen)));
    } catch (err) {
      CONFIG.logger?.warn?.("Talent Automation: could not change the result", err);
    }
    lines.push(...(await TalentMisc.afterOptions(message, chosen.filter((choice) => choice.after === "cantRefuse"))));
    await this._post(message, lines);
  }

  static async _post(message, lines) {
    if (!lines.length) return;
    const data = {
      speaker: message?.speaker ?? ChatMessage.getSpeaker(),
      content: `<div class="ffg-spend-card">${lines.map((line) => `<div class="ffg-spend-card-auto"><i class="fa-solid fa-star"></i> ${escapeHTML(line)}</div>`).join("")}</div>`,
    };
    const whisper = (message?.whisper ?? []).map((entry) => entry?.id ?? entry).filter(Boolean);
    if (whisper.length) data.whisper = whisper;
    await ChatMessage.create(data);
  }

  /* -------------------------------------------- */
  /*  Exceed Specifications on Spend Results      */
  /* -------------------------------------------- */

  /** The item a check pushed with Exceed Specifications, while it is still usable. */
  static _exceedItem(message) {
    const uuid = message?.flags?.starwarsffg?.exceedSpecs?.itemUuid;
    const item = uuid ? fromUuidSync(uuid, { strict: false }) : null;
    if (!item) return null;
    return (item.system?.status ?? "None") === "Major" ? null : item;
  }

  /** The GM's spends: damage the item one step (2 threat) or beyond use (a despair). */
  static spendOptions(message) {
    if (!this.enabled) return [];
    const item = this._exceedItem(message);
    if (!item) return [];
    return [
      { id: "exceed-specs-damage", group: "weapon", title: t("Spend.Damage", { item: item.name }), description: t("Spend.DamageDescription"), costs: { threat: 2 }, max: 1, automation: { type: "exceedSpecs", steps: 1 } },
      { id: "exceed-specs-break", group: "weapon", title: t("Spend.Break", { item: item.name }), description: t("Spend.BreakDescription"), costs: { despair: 1 }, max: 1, automation: { type: "exceedSpecs", steps: 3 } },
    ];
  }

  /** Spend Results' automation for the options above. */
  static async automate(message, automation) {
    const item = this._exceedItem(message);
    if (!item) throw new Error(t("Spend.Gone"));
    const from = Math.max(0, ITEM_STEPS.indexOf(item.system?.status ?? "None"));
    const to = ITEM_STEPS[Math.min(ITEM_STEPS.length - 1, from + (Number(automation.steps) || 1))];
    await item.update({ "system.status": to });
    return { summary: t("Spend.Done", { item: item.name, status: game.i18n.localize(CONFIG.FFG.itemstatus?.[to]?.label ?? to) }) };
  }
}
