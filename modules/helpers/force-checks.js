/**
 * Checks a Force power is combined with.
 *
 *   The Force tab    a button per check a power names (Protect's Discipline, Mind Trick's opposed Discipline, Mend, ...)
 *                    and per skill an "Empowered X" upgrade covers
 *   The roll dialog  a tick box on any check with such a skill: the free Force dice join it
 *   Attacks          Unleash, a thrown object, an illusion: a weapon made up for the roll, named and drawn as the power, so
 *                    the card's Apply Damage, Apply Crit, Spend Results and Automated Animations work as for any weapon.
 *                    What is activated on the card afterwards rewrites that weapon in the stored roll (rewrite()).
 *
 * The card carries `flags.starwarsffg.forceCheck` {itemId, kind, id, targets, difficulty, ...}: which power it was.
 */
import DiceHelpers from "./dice-helpers.js";
import ForcePowers from "./force-powers.js";
import AttackModifiers from "./attack-modifiers.js";
import RangeBands from "./range-bands.js";
import TalentCombat, { mayUse, stampUse, targetsOf } from "./talent-combat.js";
import { charOf, skillKeyOf } from "./talent-tactics.js";
import CreatureSize from "./creature-size.js";
import AnimalCompanion from "./animal-companion.js";
import ForceEffects, { BANDS, askForm, forceFree, forceMax, gainConflict, holding, isCareerSkill, flagsOf, nat, norm, powerKind, t } from "./force-effects.js";
import { escapeHTML } from "./html.js";

const FLAG = "forceCheck";

/** needs: the upgrade; vs: opposed by the targets' skill; ask: the user sets the difficulty; attack: a made-up weapon. */
const CHECKS = {
  protectunleash: [
    { id: "protect", icon: "shield-halved", skills: ["Discipline"], difficulty: 2 },
    { id: "unleash", icon: "bolt", attack: true },
  ],
  move: [
    { id: "object", icon: "meteor", needs: "Push / Propel", attack: true },
    { id: "foe", icon: "wind", needs: "Push / Propel", attack: true },
  ],
  influence: [{ id: "mindTrick", icon: "brain", skills: ["Discipline"], vs: "Discipline" }],
  battlemeditation: [{ id: "rally", icon: "flag", needs: "Rally / Rout", skills: ["Leadership"], difficulty: 3, period: "encounter" }],
  bind: [
    { id: "stagger", icon: "hand-fist", needs: "Mastery", skills: ["Discipline"], vs: "Resilience" },
    { id: "stasis", icon: "water", needs: "Powerful Stasis", skills: ["Discipline"], ask: true },
  ],
  healharm: [
    { id: "mend", icon: "briefcase-medical", needs: "Mend / Mutilate", skills: ["Medicine"], ask: true },
    { id: "mutilate", icon: "skull", needs: "Mend / Mutilate", skills: ["Medicine"], vs: "Resilience" },
  ],
  commune: [{ id: "command", icon: "paw", needs: "Command Creature", skills: ["Survival"], vs: "Discipline" }],
  misdirect: [
    { id: "unreal", icon: "ghost", needs: "Perceive the Unreal", skills: ["Deception"], vs: "Vigilance" },
    { id: "illusion", icon: "khanda", needs: "Mastery", attack: true, period: "session" },
  ],
  manipulate: [
    { id: "disable", icon: "robot", needs: "Disable Droid", skills: ["Computers", "Mechanics"], vs: "Discipline" },
    { id: "shutdown", icon: "microchip", needs: "Strength (Supreme)", skills: ["Discipline"], vs: "Resilience" },
  ],
  sense: [{ id: "read", icon: "brain", needs: "Mastery", skills: ["Discipline"], vs: "Discipline", period: "session" }],
  suppress: [{ id: "uncommit", icon: "ban", needs: "Mastery", skills: ["Discipline"], vs: "Discipline" }],
  seek: [{ id: "truth", icon: "eye", needs: "Seek Truth", skills: ["Perception", "Vigilance"], difficulty: 2 }],
  psychometry: [{ id: "veil", icon: "book-skull", needs: "Beyond the Veil", skills: ["Perception"], ask: true, conflict: 1 }],
  foresee: [{ id: "portent", icon: "hourglass-half", needs: "Mastery", skills: ["Cool", "Vigilance"], difficulty: 3, period: "session" }],
  endure: [{ id: "overcomeInjury", icon: "heart-pulse", needs: "Overcome Injury", skills: ["Resilience"], ask: true, period: "encounter" }],
};

/** Upgrades that let a power's Force dice join a skill check, by name; what else is called Empowered adds no dice. */
const JOINS = /^(?:empowered|enhanced)\b|\binfluence$/i;
const JOINS_NOT = /empowered (?:initiative|implement|brawn|agility)/i;

/** The actor's skills of a name: "Computers" is both Computers skills. */
export function skillKeys(actor, names) {
  const out = [];
  for (const name of names) {
    const exact = skillKeyOf(actor, name);
    if (exact) out.push(exact);
    else out.push(...Object.keys(actor.system?.skills ?? {}).filter((key) => norm(key).startsWith(norm(name))));
  }
  return [...new Set(out)];
}

const skillLabel = (actor, key) => game.i18n.localize(actor.system?.skills?.[key]?.label ?? key);

/** An opponent's dice in a skill: the higher of characteristic and ranks, upgraded by the lower. */
function opposition(actor, name) {
  const key = skillKeyOf(actor, name);
  const skill = actor.system?.skills?.[key];
  const characteristic = charOf(actor, skill?.characteristic ?? { Discipline: "Willpower", Resilience: "Brawn", Vigilance: "Willpower" }[name]);
  const rank = nat(skill?.rank);
  return { difficulty: Math.max(characteristic, rank), upgrades: Math.min(characteristic, rank) };
}

/** The hardest of several opponents. */
export const hardest = (tokens, skill) => tokens.map((token) => opposition(token.actor, skill)).sort((a, b) => b.difficulty + b.upgrades - (a.difficulty + a.upgrades))[0];

/** Built weapons' qualities, for the card (doNotSubmit) and for the rules (itemmodifier). */
const quality = (name, rank = 0) => ({ name, rank });
function qualityLists(list) {
  return {
    itemmodifier: list.map(({ name, rank }) => ({ _id: foundry.utils.randomID(), name, type: "itemmodifier", img: "icons/svg/item-bag.svg", system: { rank: rank || null, type: "weapon", showInQualities: true, attributes: {}, description: "" } })),
    qualities: list.map(({ name, rank }) => ({ name, totalRanks: rank || null, img: "icons/svg/item-bag.svg", description: "" })),
  };
}

export default class ForceChecks {
  /** The checks a power offers its user. */
  static forPower(actor, item, entries = ForcePowers.entries(item)) {
    if (!ForceEffects.enabled || !item) return [];
    const has = (name) => entries.some((entry) => norm(entry.name) === norm(name));
    const own = (CHECKS[powerKind(item.name)] ?? []).filter((check) => !check.needs || has(check.needs));
    const out = own.map((check) => ({ ...check, label: t(`Check.${check.id}`) }));
    for (const key of this.joined(actor, entries)) out.push({ id: `skill:${key}`, icon: "dice-d20", skills: [key], ask: true, label: skillLabel(actor, key) });
    return out;
  }

  /** The skill keys whose checks a power's Force dice may join. */
  static joined(actor, entries) {
    const out = [];
    for (const entry of entries) {
      if (!JOINS.test(entry.name) || JOINS_NOT.test(entry.name)) continue;
      const text = norm(entry.lines.filter((line) => /\bcheck|\bskill/i.test(line)).join(" "));
      for (const [key, skill] of Object.entries(actor.system?.skills ?? {})) {
        const names = [norm(key), norm(game.i18n.localize(skill.label ?? ""))].filter((name) => name.length > 3);
        if (names.some((name) => text.includes(name)) && !out.includes(key)) out.push(key);
      }
    }
    return out;
  }

  static async open(actor, item, id) {
    const check = this.forPower(actor, item).find((candidate) => candidate.id === id);
    if (!check || !actor.isOwner) return;
    const force = forceFree(actor);
    if (!force && id !== "illusion") return ui.notifications.warn(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
    const use = `${item.name}: ${check.label}`;
    if (check.period && !(await mayUse(actor, use, check.period))) return;
    const after = async () => {
      if (check.period) await stampUse(actor, use, check.period);
      await gainConflict(actor, check.conflict ?? 0);
    };
    if (check.attack) return this.attack(actor, item, id, { force, after });

    const targets = targetsOf(actor);
    let difficulty = check.difficulty ?? 2;
    let upgrades = 0;
    if (check.vs) {
      if (!targets.length) return ui.notifications.warn(t("Errors.NoTarget"));
      ({ difficulty, upgrades } = hardest(targets, check.vs));
    }
    const keys = skillKeys(actor, check.skills);
    if (!keys.length) return ui.notifications.warn(game.i18n.format("SWFFG.TalentActions.Errors.NoSkill", { skill: check.skills[0] }));
    let [skill] = keys;
    if (keys.length > 1 || check.ask) {
      const answer = await askForm(use, check.ask ? t(id === "mend" || id === "overcomeInjury" ? "Ask.Severity" : "Ask.Difficulty") : "", [
        ...(keys.length > 1 ? [{ name: "skill", label: game.i18n.localize("SWFFG.TalentActions.Ask.Skill"), options: keys.map((key) => ({ value: key, label: skillLabel(actor, key) })), value: skill }] : []),
        ...(check.ask ? [{ name: "difficulty", label: t("Field.Difficulty"), min: 0, max: 5, value: difficulty }] : []),
      ]);
      if (!answer) return;
      skill = answer.skill ?? skill;
      if (check.ask) difficulty = Math.min(5, nat(answer.difficulty));
    }
    const flag = { itemId: item.id, kind: powerKind(item.name), id, difficulty, targets: targets.map((token) => token.document.uuid) };
    return this._roll(actor, { skill, difficulty, upgrades, force, title: use, item: { name: skillLabel(actor, skill), type: "skill" }, flag, after });
  }

  static async _roll(actor, { skill, difficulty, upgrades = 0, force = 0, setback = 0, boost = 0, advantage = 0, title, item, weapon = null, notices = [], flag, after = null }) {
    const extras = TalentCombat.situation(actor, weapon, skill);
    const assemble = async (overrides) => {
      const assembled = await DiceHelpers.assemblePool({ actorData: actor.system, baseSkillKey: skill, overrides, baseDifficulty: difficulty, extraSetback: setback, extraBoost: boost, extraAdvantage: advantage, talentExtras: extras });
      if (upgrades) assembled.dicePool.upgradeDifficulty(upgrades);
      assembled.dicePool.force = Math.max(nat(assembled.dicePool.force), force);
      return assembled;
    };
    const rolled = await assemble(null);
    const label = game.i18n.localize(rolled.label);
    return DiceHelpers.displayRollDialog(await actor.sheet.getData(), rolled.dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${weapon?.name ?? label}`, rolled.label, item, title, undefined, {
      profile: DiceHelpers.buildProfileOptions(actor.system, null, rolled, assemble),
      rangeNotice: AttackModifiers.mergeNotices(...notices, TalentCombat.notice(extras)),
      talentCombat: extras,
      messageFlags: { [FLAG]: flag },
      onRolled: async () => after?.(),
    });
  }

  /* -------------------------------------------- */
  /*  Attacks                                     */
  /* -------------------------------------------- */

  /**
   * Roll an attack made with a power.
   * @param {object} options
   * @param {object[]} [options.list]  upgrades activated on an earlier Force roll, which the attack then starts with
   * @param {number} [options.force]   Force dice in the check; none when the pips were rolled before
   */
  static async attack(actor, item, id, { force = 0, list = [], after = null } = {}) {
    const flag = { itemId: item.id, kind: powerKind(item.name), id };
    const targets = targetsOf(actor);
    if (!targets.length) ui.notifications.warn(t("Errors.NoTarget"));
    flag.targets = targets.map((token) => token.document.uuid);
    if (id === "object") {
      const answer = await askForm(t("Check.object"), t("Ask.Object"), [
        { name: "silhouette", label: t("Field.Silhouette"), min: 0, max: 10, value: list.filter((record) => /^strength/i.test(record.name)).length },
        { name: "count", label: t("Field.Objects"), min: 1, max: 10, value: 1 },
      ]);
      if (!answer) return;
      flag.silhouette = nat(answer.silhouette);
      flag.count = Math.max(1, nat(answer.count));
    } else if (id === "illusion") {
      const answer = await askForm(t("Check.illusion"), t("Ask.Illusion"), [
        { name: "silhouette", label: t("Field.Silhouette"), min: 0, max: 10, value: 1 },
        { name: "count", label: t("Field.Illusions"), min: 0, max: 20, value: 0 },
      ]);
      if (!answer) return;
      flag.silhouette = nat(answer.silhouette);
      flag.count = nat(answer.count);
      force = 0;
    }
    const weapon = this.weapon(actor, item, flag, list);
    const skill = skillKeyOf(actor, id === "illusion" ? "Deception" : "Discipline");
    if (!skill) return ui.notifications.warn(game.i18n.format("SWFFG.TalentActions.Errors.NoSkill", { skill: "Discipline" }));

    // measured as the ranged attack it is; Gunnery, since no weapon is in the way of an engaged foe
    const standIn = { type: "weapon", name: weapon.name, system: { skill: { value: "Gunnery" }, range: weapon.system.range } };
    const range = RangeBands.attack(actor, standIn);
    const situation = AttackModifiers.personal(actor, standIn, { base: range?.difficulty ?? 2 });
    let difficulty = Math.max(2, range?.difficulty ?? 2);
    let upgrades = 0;
    if (id === "object") difficulty = Math.min(5, flag.silhouette);
    if (id === "foe") difficulty = range?.difficulty ?? 2;
    if (id === "illusion" && targets.length) ({ difficulty, upgrades } = hardest(targets, "Vigilance"));
    let defence = 0;
    try {
      if (id !== "illusion" && game.settings.get("starwarsffg", "useDefense")) defence = Math.max(0, ...targets.map((token) => nat(token.actor.system?.stats?.defence?.ranged) + AnimalCompanion.defence(token.actor, token)));
    } catch (err) {
      defence = 0;
    }
    const notes = situation ? { ...situation, warnings: [], options: [] } : null;
    if (range) range.lines = range.lines.slice(0, 1);
    return this._roll(actor, {
      skill,
      difficulty: Math.max(0, difficulty + (id === "illusion" ? 0 : situation?.difficulty ?? 0)),
      upgrades,
      force,
      setback: defence + (situation?.setback ?? 0),
      boost: situation?.boost ?? 0,
      advantage: situation?.advantage ?? 0,
      title: item.name,
      item: weapon,
      weapon,
      notices: [range, notes, defence ? { lines: [t("Attack.Defence", { count: defence })], warnings: [] } : null].filter(Boolean),
      flag,
      after,
    });
  }

  /** The weapon an attack is rolled as, with what has been activated so far. */
  static weapon(actor, item, flag, list = [], id = foundry.utils.randomID()) {
    const records = list.filter((record) => record.itemId === item.id && norm(record.label) !== "protect");
    const count = (name) => records.filter((record) => norm(record.name) === norm(name)).length;
    const entries = ForcePowers.entries(item);
    const has = (name) => entries.some((entry) => norm(entry.name) === norm(name));
    const dark = records.reduce((sum, record) => sum + nat(record.dark), 0);
    const light = records.reduce((sum, record) => sum + nat(record.light), 0);
    const willpower = charOf(actor, "Willpower");
    const rating = forceMax(actor);
    const active = records.some((record) => record.key === "basic");
    const reach = (steps) => BANDS[Math.min(BANDS.length - 1, 1 + steps)];
    const steps = count("Range") * (has("Range (Improved)") ? 2 : 1);
    const special = [];
    const qualities = [];
    let damage = 0;
    let crit = 0;
    let name = item.name;
    if (flag.id === "unleash") {
      name = t("Attack.Unleash");
      damage = willpower;
      crit = 4;
      if (count("Strength (Improved)")) damage = 2 * willpower + rating;
      else if (count("Strength")) damage = willpower + rating;
      if (has("Duration") && dark > 0 && !light) qualities.push(quality("Burn", 2));
      if (count("Deter / Delay")) qualities.push(quality("Ensnare", rating));
      if (count("Magnitude (Supreme)")) qualities.push(quality("Blast", willpower));
      const mastery = records.find((record) => norm(record.name) === "mastery")?.choice;
      if (mastery === "linked") qualities.push(quality("Linked", 1));
      else if (mastery === "crit") crit = 1;
      else if (mastery === "pierce") qualities.push(quality("Pierce", willpower));
      if (count("Magnitude")) special.push(t(has("Magnitude (Improved)") ? "Attack.ExtraAny" : "Attack.Extra", { count: count("Magnitude") }));
    } else if (flag.id === "object") {
      name = t("Attack.Object", { silhouette: nat(flag.silhouette) });
      damage = 5 + 5 * nat(flag.silhouette);
      if (flag.count > 1) qualities.push(quality("Auto-Fire"));
      if (flag.silhouette >= 3) special.push(t("Attack.Large"));
      if (flag.strain) qualities.push(quality("Stun Damage"));
    } else if (flag.id === "foe") {
      name = t("Attack.Foe");
      special.push(t("Attack.FoeText"));
    } else if (flag.id === "illusion") {
      name = t("Attack.Illusion");
      damage = 5 + 3 * Math.max(0, nat(flag.silhouette) - 1) + nat(flag.count);
      qualities.push(quality("Stun Damage"));
    }
    if (flag.id !== "illusion" && !active) special.unshift(t("Attack.NotActive"));
    const lists = qualityLists(qualities);
    const autoanimations = item.flags?.autoanimations;
    return {
      // the chat template draws the weapon card only for data with an id
      _id: id,
      name: `${item.name.replace(/\s*\(respec\)/i, "")}: ${name}`,
      type: "weapon",
      img: item.img,
      system: {
        damage: { value: damage, adjusted: damage },
        crit: { value: crit, adjusted: crit },
        skill: { value: flag.id === "illusion" ? "Deception" : "Discipline" },
        range: { value: BANDS.includes(flag.range) ? flag.range : reach(steps).replace(/^./, (letter) => letter.toUpperCase()) },
        special: { value: escapeHTML(special.join(" ")) },
        itemmodifier: lists.itemmodifier,
        itemattachment: [],
        doNotSubmit: { qualities: lists.qualities },
      },
      flags: { starwarsffg: { forceAttack: flag.id, forceActor: actor.uuid }, ...(autoanimations ? { autoanimations: foundry.utils.deepClone(autoanimations) } : {}) },
    };
  }

  /**
   * An upgrade was activated, given back or chosen: the attack's stored roll gets the weapon as it now is.
   * @param {string[]} rolls  the message's rolls as JSON
   * @returns {?string[]} null when the card is no such attack
   */
  static rewrite(message, actor, item, list, rolls, flag = message.flags?.starwarsffg?.[FLAG]) {
    if (!flag || flag.itemId !== item.id || !["unleash", "object", "foe"].includes(flag.id)) return null;
    let changed = false;
    const out = rolls.map((source) => {
      const data = JSON.parse(source);
      if (data?.data?.flags?.starwarsffg?.forceAttack !== flag.id) return source;
      changed = true;
      data.data = this.weapon(actor, item, flag, list, data.data._id);
      return JSON.stringify(data);
    });
    return changed ? out : null;
  }

  /* -------------------------------------------- */
  /*  Roll dialog                                 */
  /* -------------------------------------------- */

  /** Tick boxes: a power's Force dice in this check, and what a power has left waiting for one. */
  static options({ app, actor, item, skill, add }) {
    const free = ForceEffects.enabled ? forceFree(actor) : 0;
    const own = app?.messageFlags?.[FLAG];
    if (free > 0 && !own && actor.type !== "minion") {
      for (const power of ForcePowers.powers(actor)) {
        const entries = ForcePowers.entries(power);
        const fear = app?.messageFlags && "fearRoll" in app.messageFlags && entries.some((entry) => norm(entry.name) === "empoweredwill");
        if (!fear && !(skill && this.joined(actor, entries).includes(skill))) continue;
        add({ key: `fp-dice-${power.id}`, talent: power.name, label: t("Dialog.Dice", { power: power.name, count: free }), data: { [FLAG]: { itemId: power.id, kind: powerKind(power.name), id: "skill", targets: targetsOf(actor).map((token) => token.document.uuid) } }, force: free });
      }
    }
    // Foresee's Strength, Psychometry's Strength, Burst of Speed's Surge: held by a marker until used or ended
    for (const effect of holding(actor, "forceOption")) {
      const option = flagsOf(effect).forceOption;
      // a signature ability's belong to the talents' automation (helpers/signature-rules.js)
      if (!(flagsOf(effect).signatureFx ? TalentCombat.enabled : ForceEffects.enabled)) continue;
      if ((option.attack && item?.type !== "weapon") || (option.notCareer && (!skill || isCareerSkill(actor, skill)))) continue;
      const wanted = option.skills ? option.skills.includes(norm(skill)) || (option.orAttack && item?.type === "weapon") : true;
      if (!wanted) continue;
      add({
        key: `fp-held-${flagsOf(effect).tool}`,
        talent: effect.name,
        label: option.label,
        kind: option.max ? "count" : "check",
        max: option.max ?? 1,
        strain: option.max ? 0 : nat(option.strain),
        strainPer: option.max ? nat(option.strain) : 0,
        period: option.period ?? null,
        consumeMarker: option.consume ? flagsOf(effect).tool : null,
        apply: (pool, count) => {
          for (const [field, value] of Object.entries(option.add ?? {})) pool[field] = nat(pool[field]) + nat(value) * Math.max(1, nat(count));
          // Discerning Sight: the difficulty goes down, a plain die first
          for (let left = nat(option.less); left > 0; left--) {
            if (nat(pool.difficulty)) pool.difficulty -= 1;
            else if (nat(pool.challenge)) pool.challenge -= 1;
          }
          for (let left = nat(option.downgrade); left > 0 && nat(pool.challenge); left--) {
            pool.challenge -= 1;
            pool.difficulty = nat(pool.difficulty) + 1;
          }
        },
      });
    }
    if (!ForceEffects.enabled) return;
    // Ebb / Flow: whether a player's Destiny Point upgraded this check is the table's to say
    for (const holder of new Set((canvas?.tokens?.placeables ?? []).map((token) => token.actor).filter(Boolean))) {
      for (const effect of holding(holder, "forceDestiny")) {
        const { add: symbols, double, conduit } = flagsOf(effect).forceDestiny;
        const label = t(symbols.failure ? "Dialog.Ebb" : "Dialog.Flow", { name: holder.name });
        const modes = [{ value: "1", label: t("Dialog.Once") }, { value: "2", label: t("Dialog.Twice") }, ...(conduit ? [{ value: "conduit", label: t(symbols.failure ? "Dialog.Despair" : "Dialog.Triumph") }] : [])];
        add({ key: `fp-destiny-${holder.id}`, talent: effect.name, label, modes: double || conduit ? modes : modes.slice(0, 2), apply: (pool, _count, mode) => {
          for (const [field, value] of Object.entries(symbols)) pool[field] = nat(pool[field]) + nat(value) * (mode === "2" ? 2 : 1);
          if (mode === "conduit") pool[conduit] = nat(pool[conduit]) + 1;
        } });
      }
    }
  }

  /** From the ticked options: which power the card belongs to, and whom the check was aimed at. */
  static messageFlags(list) {
    const flag = list.find((choice) => String(choice.key).startsWith("fp-dice-"))?.data?.[FLAG];
    return flag ? { [FLAG]: flag } : {};
  }

  /** A target's silhouette, for what a power can hold. */
  static silhouette(target) {
    if (target.actor?.type === "vehicle") return nat(target.actor.system?.stats?.silhouette?.value ?? target.actor.system?.stats?.silhouette);
    return CreatureSize.recorded(target.actor) ?? 1;
  }
}
