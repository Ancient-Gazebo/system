/**
 * What species traits and adversaries' abilities do by themselves, read from their wording (the Talent Automation toggle).
 * They are ability ITEMS (and the abilities a species item lists), with texts out of three rule books and of the table's
 * own making. Where each comes up:
 *
 *   roll dialog    "Add [BO][BO] to all combat checks", "All allies within medium range add [BO] to Discipline checks",
 *                  "Add [SE] to social skill checks targeting this character": laid on by themselves when nothing in the
 *                  sentence is left to judge; every other sentence is a tick box of helpers/text-talents.js, which leaves out
 *                  what is done here ({@link Traits.words})
 *   after a roll   "When an opponent targets this character with a check, the opponent suffers 2 strain"
 *   Apply Damage   halved damage (swarms, ghosts), soak ignored by fire, Resists Stun
 *   on the weapons the damage of the wounded and angry (Rages when Wounded), {@link Traits.rage}
 *   after damage   a venomous attack: a button that has the target resist it (helpers/substances.js)
 *   Block prompt   attacks that make Block or Deflect cost more
 *   turn starts    Regeneration N, on the active GM
 *   Pilot          Terrifying N (a fear check for everybody on the other side), another turn, Practiced Mechanic ...
 *   maneuvers      a second one without strain (Extra Limbs), Pack Instincts and Industrious on Assist
 *
 * Dice a trait already gives through a modifier of its own are left out, as in helpers/gear-rules.js.
 */
import TalentAutomation from "./talent-automation.js";
import { alwaysOf } from "./gear-rules.js";
import RangeBands from "./range-bands.js";
import { readable } from "./talent-text.js";
import { activeCombat, currentCombatant, turnKey } from "./combat-turns.js";
import { postLines, skillKind, slug, targetsOf, tokenOf } from "./talent-combat.js";
import { recover, skillKeysOf } from "./talent-tactics.js";
import { strainTrack } from "./status-effects.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { involuntaryStrain } from "./talent-upgrades.js";

const PREFIX = "sp-";
const PEOPLE = ["character", "nemesis", "rival", "minion"];
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const COMBAT = ["brawl", "melee", "lightsaber", "rangedlight", "rangedheavy", "gunnery"];
const BANDS = ["engaged", "short", "medium", "long", "extreme"];
const SYM = "\\[(?:BO|SE|SU|FA|AD|TH|TR|DE|PR|CH|AB|DI|LI|DA)\\]";
const FIELD = { BO: "boost", SE: "setback", SU: "success", FA: "failure", AD: "advantage", TH: "threat", TR: "triumph", DE: "despair", PR: "proficiency", CH: "challenge", AB: "ability", DI: "difficulty", LI: "light", DA: "dark" };
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** The modifier types and names that already give a die, as helpers/gear-rules.js. */
const WORDS = { boost: "Boost", setback: "Setback", success: "Success", failure: "Failure", advantage: "Advantage", threat: "Threat", triumph: "Triumph", despair: "Despair", light: "Light", dark: "Dark", upgradeAbility: "Upgrade", remsetback: "Remove Setback" };

const t = (key, data) => (data ? game.i18n.format(`SWFFG.Traits.${key}`, data) : game.i18n.localize(`SWFFG.Traits.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const num = (word) => NUMBERS[String(word ?? "").toLowerCase()] ?? nat(word);
const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const symbolsIn = (text) => {
  const out = {};
  for (const [, code] of String(text ?? "").matchAll(/\[([A-Z]{2})\]/g)) if (FIELD[code]) out[FIELD[code]] = (out[FIELD[code]] ?? 0) + 1;
  return out;
};
const plainName = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const speakerOf = (actor) => ChatMessage.getSpeaker({ actor });

/** An ability's sentences, the character called "the character" throughout. */
const cache = new Map();
function sentencesOf(text, actorName) {
  const key = `${actorName}|${text}`;
  let found = cache.get(key);
  if (found) return found;
  let words = readable(text);
  // "Allies within Short range of Andor": a name, or a part of one that no rule uses
  const names = [actorName, ...String(actorName ?? "").split(/\s+/).filter((part) => /^[A-Z][a-z']{3,}$/.test(part) && !/^(?:Short|Medium|Long|Force|Light|Dark|Heavy|Imperial|Melee|Ranged|Leader|Captain|Combat|Skill|Gunnery|Star|Black)$/.test(part))].filter(Boolean);
  for (const name of names) {
    // a part of the name inside another one ("Broken Fist operatives") is not the character
    const whole = name === actorName;
    words = words.replace(new RegExp(`${whole ? "" : "(?<![A-Z][\\w']* )"}(?<![\\w-])${plainName(name)}(?![\\w-])${whole ? "" : "(?! [A-Z][a-z])"}`, "g"), "the character");
  }
  words = words
    .replace(/\b(this|the) (?:creature|adversary|individual|NPC|beast|swarm|droid)\b/gi, "the character")
    .replace(/\b(this) character\b/gi, "the character")
    .replace(/\b(?:the )+(?=the character\b)/gi, "")
    .replace(/(^|[.!?] )the character/g, "$1The character");
  found = words.split(/(?<=[.!])\s+(?=[A-Z[(])|(?<=;)\s+/).map((part) => part.trim()).filter(Boolean);
  if (cache.size > 2000) cache.clear();
  cache.set(key, found);
  return found;
}

/** Everything of an actor's that is an ability: `{name, text, sentences, attributes}`. */
function abilitiesOf(actor) {
  const out = [];
  const seen = new Set();
  const add = (name, text, attributes) => {
    const key = normalize(name);
    if (!text && !name) return;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name, text: text ?? "", sentences: sentencesOf(text, actor.name), rows: Object.values(attributes ?? {}).filter((row) => row?.modtype) });
  };
  for (const item of actor?.items ?? []) if (item.type === "ability") add(item.name, item.system?.description, item.system?.attributes);
  for (const item of actor?.items ?? []) {
    if (item.type !== "species") continue;
    for (const ability of Object.values(item.system?.abilities ?? {})) if (ability?.name) add(ability.name, ability.system?.description ?? ability.description, ability.system?.attributes);
  }
  return out;
}

const carries = (ability, field, skillKey) => {
  const word = WORDS[field];
  if (!word) return false;
  const says = (text) => String(text ?? "").includes(word) && (field !== "setback" || !/Remove/.test(text));
  return ability.rows.some((row) => (/^(?:Roll|Result|Dice) Modifiers$/.test(row.modtype) ? says(row.mod) : /^(?:Skill|Characteristic) /.test(row.modtype) && says(row.modtype) && (!row.mod || normalize(row.mod) === normalize(skillKey) || row.modtype.startsWith("Characteristic"))));
};

/** `{dice, skills, traits}` of "adds [BO] to all X checks", with the words of a sentence that change nothing cut off. */
const alwaysIn = (line) =>
  alwaysOf(
    line
      .replace(/^The character (?=adds?|gains?|removes?|upgrades?)/i, "")
      .replace(/^(?:adds?|gains?)/i, "Adds")
      .replace(/ (?:(?:that )?(?:the character|they|he|she) makes?|made by the character)(?=[.,]|$)/i, "")
  );

/** What a sentence does to the checks of others, or null: `{side: "ally"|"foe"|"any"|"target", band, dice, what}`. */
const others = new Map();
function auraOf(line) {
  if (others.has(line)) return others.get(line);
  const text = line.replace(/[.;]$/, "").replace(/ (?:that )?(?:they|he|she|it) makes?(?: against (?:enemies|foes|opponents))?$/i, "").replace(/ to the results of /i, " to ");
  const run = `(?:an? |automatic )*((?:${SYM})+)`;
  const band = "(engaged|short|medium|long|extreme)";
  let out = null;
  let found = new RegExp(`^(?:all )?(allies|friendly characters|subordinates|opponents|enemies|foes) within ${band} range(?: of the character)? (?:adds?|gains?) ${run} to (?:all |any )?(.*?)checks?$`, "i").exec(text);
  if (found) out = { side: /opponent|enem|foe/i.test(found[1]) ? "foe" : "ally", band: found[2].toLowerCase(), dice: symbolsIn(found[3]), what: found[4].trim() };
  found = out ? null : new RegExp(`^The character adds? ${run} to (allies' )?(?:the )?(.*?)checks? (?:any )?(?:characters )?within ${band} range(?: make)?$`, "i").exec(text);
  if (found) out = { side: found[2] ? "ally" : "any", band: found[4].toLowerCase(), dice: symbolsIn(found[1]), what: found[3].trim() };
  // "Add [SE] to social skill checks targeting the character", "... made against Kaminoans", "all incoming Charm rolls that ..."
  found = out ? null : new RegExp(`^(?:other characters |opponents )?adds? ${run} to (?:all |any )?(?:incoming )?(.*?)(?:checks?|rolls?) (?:made )?(?:targeting|against|that target) (?:the character|(?:the )?[A-Z][\\w']+(?: characters?)?)$`, "i").exec(text);
  if (found && !/\b(?:prone|engaged|foes?|enem|opponent|vehicle|droid|human)/i.test(text.slice(found[0].length - 24))) out = { side: "target", band: null, dice: symbolsIn(found[1]), what: found[2].trim() };
  if (out) {
    out.skills = skillsOf(out.what);
    if (!out.skills) out = null;
  }
  others.set(line, out);
  return out;
}

/** The skills a run of words stands for: [] for every check, null when it says something else as well. */
function skillsOf(what) {
  const words = what.replace(/\bskills?\b/gi, "").trim();
  if (!words) return [];
  if (/^social$/i.test(words)) return SOCIAL;
  if (/^combat$/i.test(words)) return COMBAT;
  const names = words.split(/,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/).map((name) => name.trim()).filter(Boolean);
  const known = /^(?:Athletics|Brawl|Charm|Coercion|Computers(?: \([\w ]+\))?|Cool|Coordination|Deception|Discipline|Gunnery|Knowledge(?: \([\w ]+\))?|Leadership|Lightsaber|Mechanics|Medicine|Melee|Negotiation|Perception|Piloting(?: \([\w ]+\))?|Ranged(?: \([\w ]+\))?|Resilience|Skulduggery|Stealth|Streetwise|Survival|Vigilance)$/;
  return names.every((name) => known.test(name)) ? names : null;
}

const fits = (actor, names, skillKey) => {
  const wanted = normalize(skillKey);
  if (!names.length) return true;
  return names.some((name) => {
    const plain = normalize(name);
    return plain === wanted || (["knowledge", "piloting", "ranged", "computers"].includes(plain) && wanted.startsWith(plain)) || (/[A-Z]/.test(name) && skillKeysOf(actor, name).some((key) => normalize(key) === wanted));
  });
};

/** One pattern over all of an actor's abilities: the first ability and match. */
function findIn(actor, pattern) {
  for (const ability of abilitiesOf(actor)) {
    for (const sentence of ability.sentences) {
      const match = pattern.exec(sentence);
      if (match) return { ...ability, sentence, match };
    }
  }
  return null;
}

const SECOND = /\bsecond maneuver without (?:taking|suffering|using|spending)(?: any| additional)? strain|\badditional free maneuver (?:per|each) turn/i;
const REGENERATES = /\bat the (?:beginning|start) of (?:its|their|his|her|the character's) turns?, (?:the character|they|it) (?:automatically )?heals? (?:(\d+|one|two|three|four|five) wounds?|wounds equal to)/i;
const HALVES = /\bhalves? (?:the |all )?damage (?:dealt|inflicted|it suffers|suffered)?.*\bbefore applying soak/i;
const RAGE = /\b(?:when|while) wounded\b|\b(?:when|while) (?:suffering|suffered|(?:the character |a \w+ )?has suffered)\b.*\bwounds?/i;
const RAGE_NAME = /^\s*wookiee?\s+rage\b/i;

export default class Traits {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith(PREFIX);
  }

  /** An ability's words for helpers/text-talents.js: without the sentences done here. */
  static words(actor, ability) {
    return sentencesOf(ability.system?.description ?? "", actor.name)
      .filter((line) => !alwaysIn(line).length && !auraOf(line))
      .join(" ");
  }

  /* -------------------------------------------- */
  /*  Dice                                        */
  /* -------------------------------------------- */

  /**
   * The dice traits add to a check by themselves, as ItemRules.extras' `add(pool, label)`.
   * @param {{actor: Actor, skillKey: string, target: ?Token, token: ?Token}} check
   */
  static situation({ actor, skillKey, target = null, token = null }, add) {
    if (!this.enabled || !PEOPLE.includes(actor?.type) || !skillKey) return;
    const skill = normalize(skillKey);
    const characteristic = actor.system?.skills?.[skillKey]?.characteristic;
    for (const ability of abilitiesOf(actor)) {
      for (const line of ability.sentences) {
        for (const entry of alwaysIn(line)) {
          if (!entry.traits.includes(characteristic) && !entry.skills.some((name) => fits(actor, [name], skillKey))) continue;
          const left = Object.fromEntries(Object.entries(entry.dice).filter(([field]) => !carries(ability, field, skillKey)));
          if (Object.keys(left).length) add(left, ability.name);
        }
        // Shatter Defenses
        const through = /\bignores? up to (\d+) points? of (Melee|Ranged) defen[cs]e/i.exec(line);
        if (through && target?.actor && COMBAT.includes(skill)) {
          const melee = ["brawl", "melee", "lightsaber"].includes(skill);
          const less = Math.min(nat(through[1]), nat(target.actor.system?.stats?.defence?.[melee ? "melee" : "ranged"]));
          if (less && melee === /melee/i.test(through[2])) add({ remsetback: less }, ability.name);
        }
      }
    }
    // those close by
    const own = token ?? tokenOf(actor);
    if (own && canvas?.ready) {
      const side = own.document?.disposition;
      const met = new Set();
      for (const other of canvas.tokens?.placeables ?? []) {
        if (other === own || !other.actor || !PEOPLE.includes(other.actor.type) || other.document?.hidden || this._down(other.actor)) continue;
        const friend = other.document?.disposition === side;
        let band = null;
        for (const ability of abilitiesOf(other.actor)) {
          for (const line of ability.sentences) {
            const aura = auraOf(line);
            if (!aura || aura.side === "target" || (aura.side === "ally" && !friend) || (aura.side === "foe" && friend) || !fits(actor, aura.skills, skillKey)) continue;
            // two of the same leader do no more than one
            if (met.has(`${normalize(ability.name)}|${line}`)) continue;
            band ??= RangeBands.measure(own, other).band;
            if (BANDS.indexOf(band) > BANDS.indexOf(aura.band)) continue;
            met.add(`${normalize(ability.name)}|${line}`);
            add(aura.dice, `${ability.name} (${other.name})`);
          }
        }
      }
    }
    // those it is made against
    for (const other of targetsOf(actor)) {
      if (!other.actor || other.actor.uuid === actor.uuid) continue;
      for (const ability of abilitiesOf(other.actor)) {
        for (const line of ability.sentences) {
          const aura = auraOf(line);
          if (aura?.side === "target" && fits(actor, aura.skills, skillKey)) add(aura.dice, `${ability.name} (${other.name})`);
        }
      }
    }
  }

  static _down(actor) {
    const { value, max } = actor?.system?.stats?.wounds ?? {};
    return nat(max) > 0 && nat(value) > nat(max);
  }

  /** Tick boxes with a price that the wording alone does not tell well enough. */
  static options({ actor, item, skill, add }) {
    if (!this.enabled) return;
    const kind = normalize(skill);
    const characteristic = Object.entries(actor?.system?.skills ?? {}).find(([key]) => normalize(key) === kind)?.[1]?.characteristic;
    for (const ability of abilitiesOf(actor)) {
      const name = normalize(ability.name);
      if (name === "geneticallyengineered" && ["Brawn", "Agility"].includes(characteristic)) add({ key: "sp-engineered", talent: ability.name, label: t("Option.engineered"), strain: 1, apply: (pool) => (pool.boost = nat(pool.boost) + 1) });
      if (name === "multiplepersonalities") add({ key: "sp-personalities", talent: ability.name, label: t("Option.personalities"), strain: 2, apply: (pool) => pool.upgrade(1) });
      if (name === "practicedmechanic" && kind === "mechanics" && item?.type !== "weapon") add({ key: "sp-mechanic", talent: ability.name, label: t("Option.mechanic"), quiet: true, data: { maneuver: true }, apply: (pool) => pool.upgrade(1) });
    }
  }

  /** @returns {Promise<string[]>} */
  static async afterOptions(list) {
    const chosen = list.find((entry) => entry.key === "sp-mechanic");
    const actor = chosen?.actorUuid && game.combat?.started ? await fromUuid(chosen.actorUuid) : null;
    if (actor) await applyToTargetActor(actor, { type: "take-maneuvers", count: 1 });
  }

  /** The names done with exact options here, for helpers/text-talents.js. */
  static EXACT = new Set(["geneticallyengineered", "multiplepersonalities", "practicedmechanic"]);

  /** What a check costs its roller by the ones it was made against. @returns {Promise<string[]>} */
  static async afterRoll(actor, skillKey) {
    if (!this.enabled || !actor || !skillKey) return [];
    const lines = [];
    for (const other of targetsOf(actor)) {
      if (!other.actor || other.actor.uuid === actor.uuid) continue;
      const found = findIn(other.actor, /\b(?:when an opponent targets the character with an? (.*?)check, the opponent|characters targeting the character with an? (.*?)check) suffers? (\d+) strain/i);
      if (!found) continue;
      const skills = skillsOf((found.match[1] ?? found.match[2] ?? "").trim());
      if (!skills || !fits(actor, skills, skillKey)) continue;
      const track = strainTrack(actor, true);
      const { amount, note } = involuntaryStrain(actor, nat(found.match[3]));
      if (!track || !amount) continue;
      await applyToTargetActor(actor, { type: "damage", path: `system.stats.${track}.value`, delta: amount, floor: true });
      lines.push(t("Done.targeted", { name: actor.name, count: amount, ability: found.name, target: other.name }), ...(note ? [note] : []));
    }
    return lines;
  }

  /* -------------------------------------------- */
  /*  Damage                                      */
  /* -------------------------------------------- */

  /** Rows for GearRules.defenceRows. */
  static defenceRows(target, itemData, hit) {
    if (!this.enabled || !PEOPLE.includes(target?.type)) return [];
    const out = [];
    const quality = (name) => (itemData?.system?.itemmodifier ?? []).some((mod) => normalize(String(mod?.name ?? "").replace(/<[^>]*>|\s*\d+\s*$/g, "")).startsWith(normalize(name)));
    for (const ability of abilitiesOf(target)) {
      for (const line of ability.sentences) {
        const row = (key, more, label) => out.push({ key: `sp-${slug(ability.name)}-${key}`, name: ability.name, label: label ?? line, ...more });
        if (HALVES.test(line)) {
          // "unless the weapon has the Blast or Burn quality"
          const except = /\bunless\b.*?\b(?:has|with) (?:the )?(.+?) qualit/i.exec(line)?.[1];
          if (except && except.split(/,\s*|\s+or\s+/).some((name) => name && quality(name))) continue;
          const magic = /\bunless\b.*\b(?:magic|legendary|spell)/i.test(line) && itemData?.flags?.starwarsffg?.forceAttack;
          row("half", { half: true, checked: !magic });
        }
        if (/\bfire\b.*\bBurn\b.*\bignores? the character's soak/i.test(line) || /\bBurn (?:item )?quality ignore\b.*\bsoak/i.test(line)) if (hit.burn || hit.flame) row("fire", { noSoak: true, checked: true });
        if ((/\breduces? the strain damage suffered from stun attacks by (\w+)/i.exec(line) ?? /\bmay reduce the strain damage\b.*\bstun\b.*\bby (\w+)/i.exec(line))) row("stun", { less: num(/\bby (\w+)/i.exec(line)?.[1]), onlyStrain: true, checked: true });
      }
    }
    return out;
  }

  /**
   * The wounded and angry (Rages when Wounded, Wookiee Rage): what an actor's Brawl and Melee weapons deal more right now.
   * `ActorFFG#_applySkillDamage` puts it on the weapons, as a "Skill Damage" modifier would be, so the sheet, the card and
   * Apply Damage all show it: nothing else may add it again.
   * @returns {?{damage: number, name: string}}
   */
  static rage(actor) {
    if (!this.enabled || !actor) return null;
    const critical = [...(actor.items ?? [])].some((item) => item.type === "criticalinjury" && !item.flags?.starwarsffg?.critSuppressed);
    if (!critical && !(nat(actor.system?.stats?.wounds?.value) > 0)) return null;
    const found = [];
    for (const ability of abilitiesOf(actor)) {
      const text = ability.sentences.join(" ");
      const plain = /\+(\d+) (?:damage (?:with|to) (?:Brawl|Melee)|damage to his Brawl)/i.exec(text);
      const worded = plain && RAGE.test(text);
      if (!worded && !RAGE_NAME.test(ability.name)) continue;
      // the table's own switches (helpers/pc-abilities.js) bring the damage as modifiers; one emptied of them does not
      if (ability.rows.some((row) => row.modtype === "Skill Damage")) return null;
      const more = /\bCritical(?:ly)? Injur(?:y|ed)\b[^.]*?\+(\d+) damage/i.exec(text);
      if (worded) found.push({ damage: critical && more ? nat(more[1]) : nat(plain[1]), name: ability.name });
      else found.push({ damage: critical ? 2 : 1, name: ability.name });
    }
    return found[0] ?? null;
  }

  /** Whether a quality does nothing to the target, for GearRules.resists: the ability's name. */
  static immuneTo(target, key) {
    if (!this.enabled || key !== "burn") return null;
    return findIn(target, /\bdoes not suffer (?:the )?effects of the Burn quality|\bimmune to (?:attacks with )?the Burn quality/i)?.name ?? null;
  }

  /** A venomous attack's button on the damage reactions card (helpers/talent-reactions.js). */
  static hitRows(read, attacker, target, itemData, wounds) {
    if (!this.enabled || !attacker || !target || !(wounds > 0)) return [];
    const kind = skillKind(itemData?.system?.skill?.value ?? itemData?.system?.skill);
    if (kind !== "melee") return [];
    const out = [];
    for (const ability of abilitiesOf(attacker)) {
      const text = ability.sentences.join(" ");
      if (!/\b(?:suffers? wounds from|wounded by|deals? damage)\b/i.test(text) || !/\b(?:must|resist)\b/i.test(text)) continue;
      // doses put on a weapon beforehand are the flask button's (coated weapons)
      if (/\bintroduced into food\b/i.test(text)) continue;
      const spec = read(`${ability.name} venom. ${text} fails`);
      if (spec) out.push({ reaction: "po-trait", actorUuid: target.uuid, victimUuid: target.uuid, poison: { name: ability.name, spec, by: attacker.uuid, doses: 1 }, label: game.i18n.format("SWFFG.Substances.React.Coated", { name: target.name, poison: ability.name }) });
    }
    return out;
  }

  /** Strain each use of Block / Deflect costs more against an attacker: Unbalancing Aim, Overpowering Blows. */
  static dearerBlock(attacker, talent, itemData) {
    if (!this.enabled || !attacker) return 0;
    const old = talent === "Block" ? "Parry|Block" : "Reflect|Deflect";
    const found = findIn(attacker, new RegExp(`\\b(?:characters?|those|anyone) who uses? the [\\w ,]*\\b(?:${old})\\b[\\w ,]*talents? against\\b.*?(?:(\\w+) additional (?:point of )?strain|additional (?:point of )?strain)`, "i"));
    if (!found) return 0;
    if (/\bMelee attacks\b/.test(found.sentence) && skillKind(itemData?.system?.skill?.value ?? itemData?.system?.skill) !== "melee") return 0;
    return num(found.match[1]) || 1;
  }

  /* -------------------------------------------- */
  /*  Turns, maneuvers, healing                   */
  /* -------------------------------------------- */

  /** Free maneuvers a turn holds more: Extra Limbs, Four-Armed, Expert Handler, Additional Limbs. */
  static freeManeuvers(actor) {
    if (!this.enabled) return 0;
    return findIn(actor, SECOND) || abilitiesOf(actor).some((ability) => normalize(ability.name) === "additionallimbs") ? 1 : 0;
  }

  /** What the Assist maneuver gives: Pack Instincts' second boost, Industrious' (which also heals a strain). */
  static assist(actor) {
    const names = this.enabled ? abilitiesOf(actor).map((ability) => normalize(ability.name)) : [];
    return { boost: 1 + (names.includes("packinstincts") || names.includes("industrious") ? 1 : 0), heals: names.includes("industrious") ? 1 : 0 };
  }

  static async afterAssist(actor, { heals }) {
    if (!heals) return;
    const healed = await recover(actor, "strain", heals);
    if (healed) await postLines([t("Done.industrious", { name: actor.name, count: healed })], { speaker: speakerOf(actor), icon: "fa-solid fa-heart" });
  }

  /** Wounds more each time some are recovered by rest (`bacta`: in a tank), or null: `{count, name}`. */
  static restBonus(actor, { bacta = false } = {}) {
    if (!this.enabled) return 0;
    const found = findIn(actor, /\b(?:recovers?|heals?) (?:one|1) (?:additional|extra) wound/i);
    if (!found) return 0;
    return bacta && !/bacta/i.test(found.sentence) ? 0 : 1;
  }

  /** Whether a fall does nothing: Glider. */
  static fallsSafely(actor) {
    return this.enabled ? findIn(actor, /\bdoes not suffer (?:any )?damage from falling \(see|\bcan fall safely from any height/i)?.name ?? null : null;
  }

  /** Difficulty off softening a fall: Wallcrawler. */
  static easierFall(actor) {
    return this.enabled && findIn(actor, /\breduce the damage taken from falling, reduce the difficulty\b.*\bby one/i) ? 1 : 0;
  }

  static initiativeSkills(actor) {
    return this.enabled && findIn(actor, /\bInitiative check\b.*\bmay use Survival\b/i) ? skillKeysOf(actor, "Survival") : [];
  }

  /** Wounds an adversary heals at the start of its turn. */
  static regeneration(actor) {
    if (!this.enabled) return 0;
    for (const ability of abilitiesOf(actor)) {
      const rank = nat(/^Regeneration:? (\d+)$/i.exec(ability.name)?.[1]);
      for (const line of ability.sentences) {
        const match = REGENERATES.exec(line);
        if (match) return match[1] ? num(match[1]) : rank;
      }
    }
    return 0;
  }

  static async _turnStart(actor) {
    const heals = this.regeneration(actor);
    const wounds = nat(actor.system?.stats?.wounds?.value);
    // it stops when the creature is beaten
    if (!heals || !wounds || this._down(actor)) return;
    const healed = Math.min(heals, wounds);
    await actor.update({ "system.stats.wounds.value": wounds - healed });
    await postLines([t("Done.regenerates", { name: actor.name, count: healed })], { speaker: speakerOf(actor), icon: "fa-solid fa-heart-pulse" });
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static _terrifying(actor) {
    for (const ability of abilitiesOf(actor)) {
      const rank = nat(/^Terrifying:? (\d+)$/i.exec(ability.name)?.[1]);
      if (rank) return { ...ability, rank };
    }
    return null;
  }

  static pilotEntries(actor) {
    if (!this.enabled || !PEOPLE.includes(actor?.type)) return [];
    const out = [];
    const fear = game.user.isGM && game.settings.get("starwarsffg", "enableFearChecks") ? this._terrifying(actor) : null;
    if (fear) out.push({ key: "sp-terrifying", talent: fear.name, label: t("Entry.terrifying", { name: fear.name }), icon: "fa-solid fa-face-scream", tooltip: fear.sentences.join(" ") });
    const turns = game.user.isGM && activeCombat()?.started ? findIn(actor, /\badditional turn at the end of the round/i) : null;
    if (turns) out.push({ key: "sp-turn", talent: turns.name, label: t("Entry.turn"), icon: "fa-solid fa-user-clock", tooltip: turns.sentence });
    const orb = findIn(actor, /\bper session\b.*\bmeditat\w+ to heal strain equal to twice (?:their|his) ranks in Discipline/i);
    if (orb) out.push({ key: "sp-meditate", talent: orb.name, label: t("Entry.meditate"), icon: "fa-solid fa-spa", tooltip: orb.sentence });
    return out;
  }

  static async run(actor, key) {
    if (key === "sp-terrifying") {
      const fear = this._terrifying(actor);
      const own = tokenOf(actor);
      const side = own?.document?.disposition ?? actor.prototypeToken?.disposition ?? -1;
      const picked = targetsOf(actor).map((token) => token.actor);
      const actors = picked.length ? picked : (canvas?.tokens?.placeables ?? []).filter((token) => token.actor && token !== own && !token.document.hidden && ["character", "nemesis", "rival"].includes(token.actor.type) && token.document.disposition !== side).map((token) => token.actor);
      const { default: FearCheck } = await import("../apps/fear-check.js");
      const unique = [...new Map(actors.filter((entry) => !FearCheck.immune(entry)).map((entry) => [entry.uuid, entry])).values()];
      if (!fear || !unique.length) return ui.notifications.warn(t("Errors.nobody"));
      return FearCheck.start(unique, { level: fear.rank, label: actor.name, sourceUuid: actor.uuid });
    }
    if (key === "sp-turn") {
      const combat = activeCombat();
      if (!combat) return;
      const own = tokenOf(actor);
      const last = Math.min(...combat.combatants.map((entry) => Number(entry.initiative)).filter((value) => Number.isFinite(value)), 0);
      await combat.addExtraSlot(combat.round, own?.document?.disposition ?? -1, last - 0.01);
      return postLines([t("Done.turn", { name: actor.name })], { speaker: speakerOf(actor), icon: "fa-solid fa-user-clock" });
    }
    if (key === "sp-meditate") {
      const { mayUse, stampUse } = await import("./talent-combat.js");
      if (!(await mayUse(actor, "Meditation", "session"))) return;
      const ranks = Math.max(0, ...skillKeysOf(actor, "Discipline").map((entry) => nat(actor.system.skills[entry]?.rank)));
      const healed = Math.min(2 * ranks, nat(actor.system.stats.strain?.value));
      if (healed) await applyToTargetActor(actor, { type: "damage", path: "system.stats.strain.value", delta: -healed });
      await stampUse(actor, "Meditation", "session");
      return postLines([t("Done.meditated", { name: actor.name, count: healed })], { speaker: speakerOf(actor), icon: "fa-solid fa-spa" });
    }
  }

  /** Regeneration at the start of turns, on the active GM. Call once at ready. */
  static register() {
    const seen = new Map();
    for (const combat of game.combats ?? []) if (combat.started) seen.set(combat.id, new Set([turnKey(combat)]));
    Hooks.on("updateCombat", (combat) => {
      if (!this.enabled || !game.users.activeGM?.isSelf || !combat?.started) return;
      const key = turnKey(combat);
      const done = seen.get(combat.id) ?? new Set();
      seen.set(combat.id, done);
      if (!key || done.has(key)) return;
      done.add(key);
      const actor = currentCombatant(combat)?.actor;
      if (actor) this._turnStart(actor).catch((err) => CONFIG.logger?.warn?.("Traits: the turn's start failed", err));
    });
  }
}
