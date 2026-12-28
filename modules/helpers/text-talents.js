/**
 * Talents, species traits and gear that nothing else automates, read from their own text (helpers/talent-text.js), under
 * the Talent Automation toggle. Because the wording is read and not the name, a new data set's talents come along by
 * themselves. Four things come of it:
 *
 *   roll dialog   a tick box in the Talents panel for the dice a talent gives the character in some situations ("when
 *                 constructing new items"): which situation it is stays the table's call, so nothing is ticked by itself
 *   Pilot, sheet  "tt-..." entries (and the bolt on the talent's row) for talents that are a check, or that cost something:
 *                 the right skill and difficulty, the price paid, the use counted, the text on the card
 *   Apply         the card's button, or using a talent without a check, opens the Place Effect window filled in from the text:
 *                 dice on somebody's next checks or on the checks against them, strain, soak, conditions, and for how long
 *   chat          Use a Talent on This Roll (message menu) for talents that change a result, and Spend Results options for
 *                 "spend [AD][AD] or [TR] to ..."
 *
 * NEVER COUNTED TWICE. A talent whose dice are already modifiers on the character's own copy of it (Commanding Presence's
 * removed setback, Physical Training's boost) is on every pool before any of this: `carried` leaves those parts out, looking
 * at the copy the character has rather than at a list. And a talent some other file automates by name is in
 * config/ffg-automated-talents.js and never read here: AUTOMATING A TALENT BY NAME MEANS ADDING IT TO THAT LIST.
 *
 * Markers: "talent-tt-..." with `flags.starwarsffg.textEffect` `{dice, scope, against, once}`.
 */
import AUTOMATED from "../config/ffg-automated-talents.js";
import { readTalent } from "./talent-text.js";
import TalentAutomation, { talentRanks } from "./talent-automation.js";
import { askCount, chargeStrain, mayUse, payDestiny, postLines, skillKind, slug, stampUse, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { charOf, forceRating, mark, oneTarget, rankOf, recover, rollTalentCheck, skillKeyOf } from "./talent-tactics.js";
import TalentUses from "./talent-uses.js";
import DestinySession from "./destiny-session.js";
import OpposedCheck from "./opposed-check.js";
import GearRules, { partCarries } from "./gear-rules.js";
import { MARKER, STATUS, strainTrack } from "./status-effects.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";
import PopoutEditor from "../popout-editor.js";
import Traits from "./traits.js";
import TalentUpgrades, { involuntaryStrain } from "./talent-upgrades.js";

const REWRITE_QUERY = "starwarsffg.textTalentRoll";
const PREFIX = "tt-";
const IMG = "icons/svg/book.svg";
const PEOPLE = ["character", "nemesis", "rival", "minion"];
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const LIVES = ["once", "thisRound", "untilEndOfTurn", "untilNextTurnStart", "untilEndOfNextTurn", "encounter", "session"];
/** The dice a window can put on somebody, in the order it lists them. */
const DICE = ["boost", "setback", "success", "failure", "advantage", "threat", "triumph", "despair", "upgrade", "upgradeDifficulty", "increase", "decrease", "removeSetback"];
const SYMBOL = { boost: "[BO]", setback: "[SE]", success: "[SU]", failure: "[FA]", advantage: "[AD]", threat: "[TH]", triumph: "[TR]", despair: "[DE]", force: "[FO]", proficiency: "[PR]", ability: "[AB]", difficulty: "[DI]", challenge: "[CH]" };
/** The modifiers that already do what a line says, by the field it changes ("-" for dice taken away). */
const CARRIES = { boost: "Skill Boost", "-setback": "Skill Remove Setback", setback: "Skill Setback", advantage: "Skill Add Advantage", success: "Skill Add Success", threat: "Skill Add Threat", failure: "Skill Add Failure", triumph: "Skill Add Triumph", despair: "Skill Add Despair", light: "Skill Add Light", dark: "Skill Add Dark", upgrade: "Skill Add Upgrade", decrease: "Skill Decrease Difficulty", force: "Force Boost" };
/** The same on a "Roll / Result / Dice Modifiers" row, which is for every check there is. */
const CARRIES_ALL = { boost: "Add Boost", "-setback": "Remove Setback", setback: "Add Setback", advantage: "Add Advantage", success: "Add Success", threat: "Add Threat", failure: "Add Failure", triumph: "Add Triumph", despair: "Add Despair", light: "Add Light", dark: "Add Dark", upgrade: "Upgrade Ability", upgradeDifficulty: "Upgrade Difficulty", increase: "Add Difficulty" };
/** What a line that names no skill is about, from its words. null: any check that is no attack. */
const ABOUT = [
  [/\btrack(?:s|ing)?\b|\bfollow(?:s|ing)?\b.*\btrail|\bpursu/i, ["survival", "perception", "vigilance"]],
  [/\bslic|\bdecrypt|\bencrypt|\bcode(?:s|break)|\bsecurity programs?|\bcomputer|\bdata\b|\bnexus\b/i, ["computers", "computershacking", "computerssysops", "knowledgescience", "knowledgeeducation"]],
  [/\block(?:s|ed)?\b|\bsecurity (?:device|system)|\bdisable\b/i, ["skulduggery", "computers", "computershacking", "mechanics"]],
  [/\bpoisons?\b|\bvenom|\btoxin/i, ["resilience", "medicine", "survival"]],
  [/\bfood\b|\bwater\b|\bshelter\b|\bforag/i, ["survival", "perception"]],
  [/\b(?:chase|escape)\b/i, ["piloting", "athletics", "stealth", "coordination", "vigilance"]],
  [/\bterrain\b|\bwilderness\b|\boverland|\benvironment/i, ["athletics", "coordination", "survival", "piloting", "resilience", "stealth", "perception"]],
  [/\banimals?\b|\bbeasts?\b|\bcreatures?\b|\bmounts?\b/i, ["survival", "athletics", "perception", "medicine", "charm"]],
  [/\bcriminal|\bunderworld|\bblack market/i, ["streetwise", "charm", "coercion", "deception", "negotiation", "leadership"]],
  [/\bbuy|\bsell|\bpurchas|\bprice|\bhaggl|\brarity|\bbargain|\bmarket\b/i, ["negotiation", "charm", "streetwise", "deception", "coercion"]],
  [/\bcybernetic/i, ["mechanics", "medicine", "computers", "cybernetics"]],
  [/\bconstruct|\bcraft|\brepair|\bbuild|\bmodif|\bcreat(?:e|ing) (?:new )?items?|\bdroids?\b|\bdevices?\b|\binstall/i, ["mechanics", "computers", "medicine", "survival", "knowledgescience"]],
  [/\binvestigat|\bsearch|\bresearch|\bclue|\binformation|\bscholar|\bacademic|\bhistor/i, ["perception", "streetwise", "knowledge", "vigilance", "charm", "deception", "negotiation"]],
  [/\bpersua|\bconvinc|\bdelegat|\bpolitic|\binterrogat|\binteract/i, SOCIAL],
  [/\bplanet|\bastrogat|\bnavigat|\bhyperspace/i, ["knowledge", "survival", "streetwise", "piloting"]],
];

const t = (key, data) => (data ? game.i18n.format(`SWFFG.TextTalents.${key}`, data) : game.i18n.localize(`SWFFG.TextTalents.${key}`));
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** One spelling of a talent's name: "Hunter (Imp)*" is Hunter (Improved). */
export const talentKey = (name) => normalize(String(name ?? "").normalize("NFD").replace(/\(imp\)/i, "(Improved)").replace(/\(sup\)/i, "(Supreme)").replace(/\(respec\)/i, ""));
const baseKey = (name) => normalize(String(name ?? "").replace(/\((?:improved|imp|supreme|sup|respec)\)/gi, ""));
/** A rules text for a window or a card: its codes drawn as dice symbols. */
export const rich = (text) => PopoutEditor.replaceDiceSymbols(escapeHTML(text));
/** The same for a tooltip, where symbols are words. */
const WORDS = { BO: "boost", SE: "setback", SU: "success", FA: "failure", AD: "advantage", TH: "threat", TR: "triumph", DE: "despair", FO: "Force die", FP: "Force point", PR: "proficiency die", AB: "ability die", DI: "difficulty", CH: "challenge die", LI: "light side", DA: "dark side" };
export const wordy = (text) => String(text ?? "").replace(/(?:\[[A-Z]{2}\])+/g, (run) => {
  const codes = run.match(/[A-Z]{2}/g);
  const same = codes.every((code) => code === codes[0]);
  return same && WORDS[codes[0]] ? `${codes.length} ${WORDS[codes[0]]}` : codes.map((code) => WORDS[code] ?? code).join(", ");
});
const KNOWN = new Set(AUTOMATED);
/** Abilities the table plays by hand on purpose; "Agility Special Ability" ... are helpers/characteristic-abilities.js'. */
const LEFT = new Set(["shapeshift", "iknowaslecrotorian", "naturesrefuge", "stolenmemories", "operativeontherun", "badknees", "lookmeintheeye", "rebirth", "awakenedpotential", "memoryblock", "antiquepilot", "backwardscompatibility", "ineedtokillsomeone",
  // the Netrunning module's own
  "codeslinger", "customcode", "customrig", "burnthrough", "defensiveslicing"]);
const cache = new Map();

/** What a text says, read once. */
function readOf(source) {
  const key = `${source.name}|${source.activation ?? ""}|${source.text}`;
  if (!cache.has(key)) {
    if (cache.size > 3000) cache.clear();
    cache.set(key, readTalent({ name: source.name, text: source.text, activation: source.activation }));
  }
  return cache.get(key);
}

const SKILL_WORDS = { knowledge: "knowledge", piloting: "piloting", ranged: "ranged", computers: "computers" };
/** Whether a skill of the reader ("Knowledge", "Ranged: Light", "any") covers a skill key. */
function covers(name, skill, text = "") {
  const wanted = normalize(name);
  if (wanted === "any") {
    if (/\b(?:any|all|every|each|their next|next) (?:\w+ )?checks?\b/i.test(text) && !ABOUT.some(([pattern]) => pattern.test(text))) return true;
    if (skillKind(skill)) return false;
    const about = ABOUT.find(([pattern]) => pattern.test(text));
    return about ? about[1].some((entry) => covers(entry, skill)) : true;
  }
  return wanted === skill || (SKILL_WORDS[wanted] !== undefined && skill.startsWith(wanted));
}

export default class TextTalents {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith(PREFIX);
  }

  /* -------------------------------------------- */
  /*  What the character has                      */
  /* -------------------------------------------- */

  /** The modifiers on the character's own copies of a talent: its item, and its boxes in the trees. */
  static _attributes(actor, name) {
    const wanted = talentKey(name);
    const out = [];
    for (const item of actor?.items ?? []) {
      if (item.type === "talent" && talentKey(item.name) === wanted) out.push(...Object.values(item.system?.attributes ?? {}));
      if (item.type === "specialization") {
        for (const box of Object.values(item.system?.talents ?? {})) if (box?.islearned && talentKey(box.name) === wanted) out.push(...Object.values(box.attributes ?? {}));
      }
    }
    return out.filter((row) => row?.modtype);
  }

  /** Talents and traits with a text nothing else automates; with `gear` also the lines of worn items and of the weapon `rolled`. */
  static sources(actor, { gear = false, rolled = null } = {}) {
    const out = [];
    const seen = new Set();
    const add = (source) => {
      const key = talentKey(source.name);
      if (!key || !source.text || seen.has(key) || KNOWN.has(key) || LEFT.has(key) || key.endsWith("specialability")) return;
      seen.add(key);
      out.push(source);
    };
    for (const talent of actor?.talentList ?? []) {
      const { activation } = talent;
      add({ kind: "talent", name: talent.name, rank: nat(talent.rank) || 1, text: talent.description ?? "", activation: String(typeof activation === "object" ? activation?.value ?? "" : activation ?? ""), attributes: () => this._attributes(actor, talent.name) });
    }
    for (const item of actor?.items ?? []) {
      if (item.type === "ability" && !Traits.EXACT.has(talentKey(item.name))) add({ kind: "ability", name: item.name, rank: 1, text: Traits.words(actor, item), activation: "", attributes: () => Object.values(item.system?.attributes ?? {}) });
    }
    if (gear) for (const source of GearRules.sources(actor, rolled)) add(source);
    return out;
  }

  /** Whether the character's copy already gives a line's dice to a skill, on every check it makes. */
  static carried(actor, source, field, skill) {
    const wanted = CARRIES[field];
    const characteristic = normalize(actor?.system?.skills?.[skillKeyOf(actor, skill)]?.characteristic);
    return source.attributes().some((row) => {
      if (/^(?:Roll|Result|Dice) Modifiers$/.test(row.modtype)) return row.mod === CARRIES_ALL[field];
      if (!wanted) return false;
      if (row.modtype !== wanted && !(wanted.startsWith("Skill ") && row.modtype === `Characteristic ${wanted.slice(6)}`)) return false;
      const mod = normalize(row.mod);
      return !mod || mod === normalize(skill) || mod === characteristic || field === "force";
    });
  }

  /** What a line's number stands for on this character. `asked`: only the strain spent tells. */
  static amount(actor, per, source, skill = null) {
    if (!per) return 1;
    if (per.kind === "talent") return talentKey(per.name) === talentKey(source?.name) ? nat(source.rank) || 1 : nat(talentRanks(actor, per.name)) || (baseKey(per.name) === baseKey(source?.name) ? nat(source?.rank) || 1 : 0);
    if (per.kind === "skill") {
      if (per.name === "that") return nat(rankOf(actor, skill));
      if (per.name === "Knowledge") return Math.max(0, ...Object.entries(actor?.system?.skills ?? {}).filter(([key]) => normalize(key).startsWith("knowledge")).map(([, entry]) => nat(entry?.rank)));
      return Math.max(...per.name.split("|").map((name) => nat(rankOf(actor, name))));
    }
    if (per.kind === "characteristic") return nat(charOf(actor, per.name));
    if (per.kind === "force") return nat(forceRating(actor));
    if (per.kind === "destiny") return nat(game.settings.get("starwarsffg", per.name === "dark" ? "dPoolDark" : "dPoolLight"));
    return 1;
  }

  static _tooltip(source, sentence = null) {
    return wordy(`${source.name}: ${sentence ?? readOf(source).text}`);
  }

  /* -------------------------------------------- */
  /*  The roll dialog                             */
  /* -------------------------------------------- */

  static _words(dice, remove) {
    return Object.entries(dice)
      .map(([field, count]) => {
        if (SYMBOL[field]) return `${remove ? t("Remove") : t("Add")} ${count > 5 ? `${count} ${SYMBOL[field]}` : SYMBOL[field].repeat(count)}`;
        return t(`Dice.${field}`, { count });
      })
      .join(", ");
  }

  /** The words after the dice: when it counts. */
  static _when(sentence) {
    const found = /\b(?:when|while|if|to(?: all)? (?:their |his )?checks?(?: made)? (?:to|for|when|involving|while|with|that|related)|checks? (?:made )?(?:to|for|when|involving|while|with|related)|involving|targeting|against) [^.;]*/i.exec(sentence)?.[0] ?? "";
    const short = found.replace(/\[[A-Z]{2}\]/g, "").replace(/\bper rank of [^,.;]*/i, "").replace(/\s+/g, " ").trim();
    return short.length > 90 ? `${short.slice(0, 88).replace(/\s+\S*$/, "")}…` : short;
  }

  static _apply(pool, dice, remove, count) {
    for (const [field, each] of Object.entries(dice)) {
      const amount = each * count;
      if (field === "upgrade") pool.upgrade(amount);
      else if (field === "upgradeDifficulty") pool.upgradeDifficulty(amount);
      else if (field === "increase") pool.difficulty = nat(pool.difficulty) + amount;
      else if (field === "decrease") {
        for (let left = amount; left > 0; left--) {
          if (nat(pool.difficulty)) pool.difficulty -= 1;
          else if (nat(pool.challenge)) pool.challenge -= 1;
        }
      } else if (field === "downgrade") {
        for (let left = amount; left > 0 && nat(pool.challenge); left--) {
          pool.challenge -= 1;
          pool.difficulty = nat(pool.difficulty) + 1;
        }
      } else if (remove && field === "setback") pool.remsetback = nat(pool.remsetback) + amount;
      else if (remove) pool[field] = Math.max(0, nat(pool[field]) - amount);
      else pool[field] = nat(pool[field]) + amount;
    }
  }

  /**
   * Tick boxes for the talents panel (helpers/talent-options.js).
   * @param {{app: RollBuilderFFG, actor: Actor, item: ?Item, skill: string, add: function(object): void}} context
   */
  static options({ actor, item, skill, add }) {
    if (!PEOPLE.includes(actor?.type)) return;
    this._optionsOf(actor, "own", null, { actor, item, skill, add });
    // what those the check is made against, and allies close by, always do to it (Indistinguishable, Supporting Evidence)
    const own = tokenOf(actor);
    const seen = new Set();
    const others = [...targetsOf(actor).map((token) => [token, "foe"]), ...(own ? tokensNear(own, { side: "ally", band: "medium" }).map((token) => [token, "ally"]) : [])];
    for (const [token, whose] of others) {
      if (!token.actor || token.actor.uuid === actor.uuid || seen.has(`${token.actor.uuid}|${whose}`)) continue;
      seen.add(`${token.actor.uuid}|${whose}`);
      this._optionsOf(token.actor, whose, token, { actor, item, skill, add });
    }
  }

  /** The tick boxes one character's talents bring to a check: its own, or another's (`token`). */
  static _optionsOf(owner, whose, token, { actor: roller, item, skill, add }) {
    const actor = owner;
    const key = normalize(skill);
    const attack = item?.type === "weapon";
    for (const source of this.sources(owner, { gear: whose === "own", rolled: item })) {
      const read = readOf(source);
      read.changes.forEach((change, index) => {
        if (change.whose !== whose || change.after || change.check) return;
        // somebody else's price is not the roller's to pay, and what is used so often is used from their own sheet
        if (token && (read.check || change.costs.strain || change.costs.strainUpTo || change.costs.destiny || change.costs.wounds || /\((?:improved|imp|supreme|sup)\)/i.test(source.name) || TalentUses.frequency({ description: source.text }))) return;
        // what an action or a maneuver gives is put on by using it
        if (["action", "maneuver"].includes(read.time) || (change.life && !change.life.once)) return;
        if (source.kind === "gear" && !source.rules && !change.dice.boost && !(change.remove && change.dice.setback)) return;
        // what makes its wearer hard to notice is on somebody else's check
        if (source.kind === "gear" && !change.remove && ["setback", "failure", "threat", "despair", "increase", "upgradeDifficulty"].some((field) => change.dice[field]) && !change.dice.success && !/\bsuffers?\b/i.test(change.text)) return;
        if (!change.skills.some((name) => covers(name, key, change.text))) return;
        if (attack !== change.skills.some((name) => ["brawl", "melee", "lightsaber", "rangedlight", "rangedheavy", "gunnery", "ranged"].includes(normalize(name))) && !change.skills.includes("any")) return;
        const costs = this._costs(actor, source, change.costs);
        const each = change.per && change.per.kind !== "strain" ? this.amount(actor, change.per, source, skill) : 1;
        if (!each) return;
        const parts = [{ dice: change.dice, remove: change.remove }, ...(change.alt ? [change.alt] : [])].filter(({ dice, remove }) => {
          const field = Object.keys(dice)[0];
          return token || (!this.carried(actor, source, remove ? `-${field}` : field, skill) && !partCarries(source, remove ? `-${field}` : field, skill));
        });
        if (!parts.length) return;
        const total = (dice) => Object.fromEntries(Object.entries(dice).map(([field, count]) => [field, count * each]));
        // Force dice are the dialog's to count: several talents that let them join a check do not add up
        const force = Math.max(0, ...parts.filter((part) => !part.remove).map((part) => nat(total(part.dice).force)));
        const when = this._when(change.text);
        const label = (part) => this._words(total(part.dice), part.remove);
        const period = TalentUses.frequency({ description: source.text });
        const several = costs.upTo > 0;
        add({
          key: `${PREFIX}${slug(source.name)}-${index}${token ? `-${token.id}` : ""}`,
          talent: token ? `${source.name} (${token.name})` : source.name,
          actorUuid: roller.uuid,
          label: `${parts.length === 1 ? label(parts[0]) : t("Either")}${when ? ` (${when})` : ""}`,
          symbols: true,
          ...(force ? { force } : {}),
          tooltip: this._tooltip(source, change.text),
          strain: several ? 0 : costs.strain,
          ...(several ? { kind: "count", max: costs.upTo, strainPer: 1 } : {}),
          period,
          destiny: costs.destiny > 0,
          quiet: !several && !costs.strain && !costs.destiny && !period,
          ...(parts.length > 1 ? { modes: parts.map((part, at) => ({ value: String(at), label: wordy(label(part)) })) } : {}),
          // "when making a Daunting or harder check"
          ...(/\bDaunting\b/.test(change.text) && !change.dice.decrease ? { visible: (dialog) => nat(dialog.dicePool?.difficulty) + nat(dialog.dicePool?.challenge) >= 4 } : {}),
          apply: (pool, count, mode) => {
            const part = parts[Number(mode) || 0] ?? parts[0];
            const { force: _force, ...dice } = total(part.dice);
            this._apply(pool, dice, part.remove, several ? count : 1);
          },
        });
      });
    }
  }

  /** What using it costs this character. */
  static _costs(actor, source, costs) {
    return { strain: costs.strain, upTo: costs.strainUpTo ? this.amount(actor, costs.strainUpTo, source) : 0, destiny: costs.destiny, wounds: costs.wounds };
  }

  /* -------------------------------------------- */
  /*  Using one                                   */
  /* -------------------------------------------- */

  /** What the Place Effect window would start with; null when the text puts nothing on anybody. */
  static _placement(actor, source, read) {
    const { placed } = read;
    // dice lines that need no roll of the user's own to be chosen from
    const lines = read.changes.filter((change) => !change.after && (change.whose !== "own" || change.life || ["action", "maneuver"].includes(read.time)) && !(change.check && change.whose === "own"));
    if (!lines.length && !placed.statuses.length && !["strain", "wounds", "defence", "soak"].some((field) => placed[field])) return null;
    const first = lines[0] ?? null;
    const dice = {};
    for (const line of lines.filter((entry) => entry.whose === first?.whose)) {
      const each = line.per ? this.amount(actor, line.per, source) : 1;
      for (const [field, count] of Object.entries(line.dice)) {
        const name = line.remove ? (field === "setback" ? "removeSetback" : null) : field;
        if (name && DICE.includes(name)) dice[name] = (dice[name] ?? 0) + count * Math.max(1, each);
      }
    }
    const number = (entry) => (entry ? entry.sign * entry.count * Math.max(1, entry.per ? this.amount(actor, entry.per, source) : 1) : 0);
    const against = Boolean(first) && /\bchecks? (?:made )?(?:targeting|against) (?:the character|them|him|the user|those|these|affected)/i.test(first.text);
    return {
      dice,
      against,
      side: first ? { own: "self", ally: "ally", foe: against ? "self" : "enemy" }[first.whose] : placed.strain?.sign < 0 || placed.wounds?.sign < 0 || placed.defence || placed.soak ? "ally" : "enemy",
      scope: first?.skills ?? ["any"],
      life: first?.life ?? read.life ?? null,
      strain: number(placed.strain),
      wounds: number(placed.wounds),
      defence: number(placed.defence),
      soak: number(placed.soak),
      statuses: placed.statuses,
      band: ["engaged", "short", "medium", "long", "extreme"].find((band) => new RegExp(`\\b${band}\\b`, "i").test(read.text)) ?? "medium",
    };
  }

  /** Whether a talent is something to press a button for, rather than dice on the character's own checks. */
  static _active(actor, source, read) {
    if (read.check) return true;
    // a trait's or homebrew ability's text is rarely written as rules a machine could place
    const paid = read.costs.strain || read.costs.strainUpTo || read.costs.destiny || read.costs.wounds;
    if (source.kind !== "talent") return ["action", "maneuver", "outOfTurn"].includes(read.time) && Boolean(paid || this._placement(actor, source, read));
    // its price belongs to a tick box, a changed result or a spent symbol
    const elsewhere = read.changes.some((change) => change.whose === "own" && !change.life) || read.changes.some((change) => change.after) || read.spends.length > 0;
    if (["action", "maneuver"].includes(read.time)) return true;
    return Boolean((paid || TalentUses.frequency({ description: source.text })) && !elsewhere && (paid || this._placement(actor, source, read)));
  }

  static pilotEntries(actor) {
    if (!this.enabled || !["character", "nemesis", "rival"].includes(actor?.type)) return [];
    const out = [];
    for (const source of this.sources(actor)) {
      try {
        const read = readOf(source);
        if (!this._active(actor, source, read)) continue;
        const period = TalentUses.frequency({ description: source.text });
        out.push({
          key: `${PREFIX}${slug(source.name)}`,
          talent: source.name,
          label: source.name,
          icon: read.check ? "fa-solid fa-dice-d20" : "fa-solid fa-star",
          tooltip: wordy(read.text),
          used: Boolean(period) && TalentUses.enabled && TalentUses.used(actor, slug(source.name), period),
          action: read.time === "action",
          maneuver: read.time === "maneuver",
        });
      } catch (err) {
        CONFIG.logger?.warn?.(`Talent texts: could not read ${source.name}`, err);
      }
    }
    return out;
  }

  /** The text for a card or a window, with the Improved and Supreme versions the character has. */
  static fullText(actor, source, read) {
    const more = this.sources(actor).filter((other) => other.name !== source.name && baseKey(other.name) === baseKey(source.name) && talentKey(source.name) === baseKey(source.name));
    return [read.text, ...more.map((other) => `${other.name}: ${readOf(other).text}`)].join(" ");
  }

  static _source(actor, key) {
    return this.sources(actor).find((source) => `${PREFIX}${slug(source.name)}` === key) ?? null;
  }

  /** Whether a price can be paid, saying so when not. */
  static _affordable(actor, costs) {
    if (costs.destiny) {
      const empty = DestinySession.emptyReason(DestinySession.side(actor));
      if (empty) return void ui.notifications.warn(empty) ?? false;
    }
    return true;
  }

  static async _pay(actor, talent, { strain = 0, wounds = 0, destiny = 0 }) {
    const lines = [];
    if (strain > 0) {
      const track = await chargeStrain(actor, strain);
      if (track) lines.push(t(track === "wounds" ? "Paid.StrainAsWounds" : "Paid.Strain", { name: actor.name, count: strain, talent }));
    }
    if (wounds > 0) {
      await applyToTargetActor(actor, { type: "damage", path: "system.stats.wounds.value", delta: wounds });
      lines.push(t("Paid.Wounds", { name: actor.name, count: wounds, talent }));
    }
    for (let i = 0; i < destiny; i++) {
      const paid = await payDestiny(actor);
      lines.push(DestinySession.spentText(paid.side, paid.pool));
    }
    return lines;
  }

  static async run(actor, key, pilot = {}) {
    const source = this._source(actor, key);
    if (!source) return;
    const read = readOf(source);
    const period = TalentUses.frequency({ description: source.text });
    if (period && !(await mayUse(actor, source.name, period))) return;
    const costs = this._costs(actor, source, read.costs);
    if (this._affordable(actor, costs) === false) return;
    let strain = costs.strain;
    if (costs.upTo) {
      strain = await askCount(source.name, t("Ask.Strain", { max: costs.upTo }), costs.upTo);
      if (!strain) return;
    }
    const price = { strain, wounds: costs.wounds, destiny: costs.destiny };
    const place = Boolean(this._placement(actor, source, read));
    if (read.check) return this._roll(actor, key, source, read, { period, pilot, price, place, strain: costs.upTo ? strain : 0 });

    if (read.time === "action") await pilot.spendAction?.();
    else if (read.time === "maneuver" && !(await (pilot.spendManeuver ?? (async () => true))())) return;
    const lines = await this._pay(actor, source.name, price);
    if (period) await stampUse(actor, source.name, period);
    await this._postText(actor, source, read, lines);
    if (place) {
      const done = await this.place(actor, source, read, costs.upTo ? strain : 0);
      if (done?.length) await postLines(done, { speaker: ChatMessage.getSpeaker({ actor }) });
    }
  }

  static async _roll(actor, key, source, read, { period, pilot, price, place, strain }) {
    const { check } = read;
    let { difficulty } = check;
    let opposed = null;
    let targetUuid = targetsOf(actor)[0]?.document?.uuid ?? null;
    if (check.opposed) {
      const target = oneTarget(actor);
      if (!target) return;
      targetUuid = target.document?.uuid ?? null;
      const against = check.opposed.length ? OpposedCheck.hardest([target], check.opposed) : OpposedCheck.defaultFor([target], skillKeyOf(actor, check.skills[0]) ?? check.skills[0]) ?? "Discipline";
      opposed = { actor: target.actor, skill: against };
      difficulty = 0;
    } else if (check.ask) {
      const asked = await DialogV2.prompt({
        window: { title: source.name },
        classes: ["dialog", "starwarsffg"],
        content: `<p>${escapeHTML(t("Ask.Difficulty", { rule: check.ask }))}</p><div class="form-group"><input type="number" name="count" min="0" max="8" value="${difficulty}" autofocus /></div>`,
        ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => Number(button.form.elements.count.value) },
        rejectClose: false,
      });
      if (!Number.isFinite(asked)) return;
      difficulty = nat(asked);
    }
    const ranks = check.less ? nat(talentRanks(actor, check.less.talent)) || (baseKey(check.less.talent) === baseKey(source.name) ? nat(source.rank) : 0) : 0;
    return rollTalentCheck(actor, {
      key,
      talent: source.name,
      skills: check.skills,
      difficulty: Math.max(0, difficulty - (check.less?.downgrade ? 0 : ranks)),
      downgrade: check.less?.downgrade ? ranks : 0,
      opposed,
      characteristic: check.characteristic,
      period,
      // out of the character's own turn, or free: nothing of the turn is spent
      pilot: read.time === "action" ? pilot : { spendManeuver: pilot.spendManeuver },
      asManeuver: read.time === "maneuver",
      data: { place, text: this.fullText(actor, source, read), textStrain: strain, targetUuid },
      after: async (message) => {
        const lines = await this._pay(actor, source.name, price);
        if (lines.length) await postLines(lines, { speaker: message.speaker, whisperLike: message });
      },
    });
  }

  static async _postText(actor, source, read, lines = []) {
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<div class="ffg-spend-card ffg-talent-use-card"><div class="ffg-spend-card-title"><i class="fa-solid fa-star"></i> <strong>${escapeHTML(game.i18n.format("SWFFG.TalentUses.Card", { name: actor.name, talent: source.name }))}</strong></div>${lines.map((line) => `<div class="ffg-spend-card-auto"><i class="fa-solid fa-bolt"></i> ${escapeHTML(line)}</div>`).join("")}<div class="ffg-spend-card-desc">${rich(this.fullText(actor, source, read))}</div></div>`,
    });
  }

  /** The card's Apply button (helpers/talent-actions.js). */
  static async apply(message, actor, flag) {
    const source = this._source(actor, flag.key) ?? { kind: "talent", name: flag.talent, rank: Math.max(1, nat(talentRanks(actor, flag.talent))), text: flag.text ?? "", activation: "", attributes: () => [] };
    const roll = message.rolls?.find?.((entry) => entry?.ffg);
    const lines = await this.place(actor, source, readOf(source), nat(flag.textStrain), { success: nat(roll?.ffg?.success), targetUuid: flag.targetUuid });
    return lines?.length ? { lines } : null;
  }

  /* -------------------------------------------- */
  /*  Place Effect                                */
  /* -------------------------------------------- */

  static _scopeOptions(scope) {
    const names = scope.filter((name) => name !== "any");
    const own = names.map(normalize);
    const social = own.length === SOCIAL.length && SOCIAL.every((name) => own.includes(name));
    const combat = own.length >= 5 && own.includes("gunnery") && own.includes("melee");
    const pick = !names.length ? "any" : social ? "social" : combat ? "combat" : "named";
    const options = [["any", t("Scope.any")], ["combat", t("Scope.combat")], ["social", t("Scope.social")], ["noncombat", t("Scope.noncombat")]];
    if (pick === "named") options.push(["named", names.join(", ")]);
    return options.map(([value, label]) => `<option value="${value}" ${value === pick ? "selected" : ""}>${escapeHTML(label)}</option>`).join("");
  }

  /**
   * Ask what a talent does to whom, filled in from its text, and put it on.
   * @returns {Promise<?string[]>} lines for the chat, null when called off
   */
  static async place(actor, source, read, strain = 0, options = {}) {
    const { picked, plan } = await this._ask(actor, source, read, strain, options);
    return picked ? this._put(actor, source, picked, plan) : null;
  }

  /** The window itself: what was filled in (null: closed), and the plan it started from. */
  static async _ask(actor, source, read, strain = 0, { success = 0, targetUuid = null } = {}) {
    const plan = this._placement(actor, source, read) ?? { dice: {}, against: false, side: "self", scope: ["any"], life: null, strain: 0, wounds: 0, defence: 0, soak: 0, statuses: [], band: "medium" };
    if (strain) for (const line of read.changes) if (line.per?.kind === "strain") for (const field of Object.keys(line.dice)) if (plan.dice[field]) plan.dice[field] = strain;
    const own = tokenOf(actor);
    const near = own ? tokensNear(own, { side: "any", band: "extreme" }) : canvas?.tokens?.placeables?.filter((token) => token.actor && (!token.document.hidden || game.user.isGM)) ?? [];
    const chosen = new Set(targetsOf(actor).map((token) => token.document.uuid));
    if (targetUuid) chosen.add(targetUuid);
    const close = own ? new Set(tokensNear(own, { side: "any", band: plan.band }).map((token) => token.document.uuid)) : new Set();
    const mine = own?.document?.disposition;
    const people = near.filter((token) => token !== own && (PEOPLE.includes(token.actor?.type) || token.actor?.type === "vehicle"));
    const everybody = /\ball(?: \w+)? (?:allies|enemies|foes|opponents|beings|characters)\b|\ballies within\b|\beach ally\b/i.test(read.text);
    const row = (value, label, checked) => `<label style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="who" value="${escapeHTML(value)}" ${checked ? "checked" : ""} /> ${escapeHTML(label)}</label>`;
    const list = [
      row(`actor:${actor.uuid}`, t("Self", { name: actor.name }), plan.side === "self"),
      ...people
        .sort((a, b) => Number(close.has(b.document.uuid)) - Number(close.has(a.document.uuid)) || a.name.localeCompare(b.name))
        .map((token) => {
          const friend = token.document.disposition === mine;
          const wanted = plan.side === (friend ? "ally" : "enemy");
          return row(token.document.uuid, token.name, plan.side !== "self" && (chosen.size ? chosen.has(token.document.uuid) : wanted && everybody && close.has(token.document.uuid)));
        }),
    ].join("");
    const number = (name, value, min = 0) => `<input type="number" name="${name}" value="${value || 0}" min="${min}" style="width:3.5em;flex:none;" />`;
    const life = plan.life ? LIVES.find((name) => plan.life[name]) ?? (plan.life.rounds || plan.life.roundsFrom ? "rounds" : "once") : "once";
    const rounds = plan.life?.rounds ?? (plan.life?.roundsFrom ? Math.max(1, this.amount(actor, plan.life.roundsFrom, source)) : 1);
    const picked = await DialogV2.prompt({
      window: { title: t("PlaceTitle", { talent: source.name }) },
      classes: ["dialog", "starwarsffg", "ffg-place-effect"],
      position: { width: 560 },
      content: `<p class="notes">${rich(this.fullText(actor, source, read))}</p>${success ? `<p class="notes">${escapeHTML(t("Successes", { count: success }))}</p>` : ""}
        <div style="display:flex;gap:1em;">
          <div style="flex:1;"><strong>${escapeHTML(t("Who"))}</strong><div style="display:flex;flex-direction:column;gap:0.2em;max-height:20em;overflow:auto;">${list}</div></div>
          <div style="flex:1;"><strong>${escapeHTML(t("What"))}</strong>
            <div style="display:grid;grid-template-columns:1fr auto;gap:0.15em 0.5em;align-items:center;">${DICE.map((field) => `<span>${escapeHTML(t(`Field.${field}`))}</span>${number(field, plan.dice[field])}`).join("")}
            <span>${escapeHTML(t("Field.defence"))}</span>${number("defence", plan.defence, -9)}<span>${escapeHTML(t("Field.soak"))}</span>${number("soak", plan.soak, -9)}
            <span>${escapeHTML(t("Field.strain"))}</span>${number("strain", plan.strain, -99)}<span>${escapeHTML(t("Field.wounds"))}</span>${number("wounds", plan.wounds, -99)}</div>
          </div>
        </div>
        <div class="form-group"><label>${escapeHTML(t("Whose"))}</label><select name="against"><option value="">${escapeHTML(t("WhoseOwn"))}</option><option value="1" ${plan.against ? "selected" : ""}>${escapeHTML(t("WhoseAgainst"))}</option></select></div>
        <div class="form-group"><label>${escapeHTML(t("Checks"))}</label><select name="scope">${this._scopeOptions(plan.scope)}</select></div>
        <div class="form-group"><label>${escapeHTML(t("Lasts"))}</label><select name="life">${[...LIVES, "rounds"].map((name) => `<option value="${name}" ${name === life ? "selected" : ""}>${escapeHTML(t(`Life.${name}`))}</option>`).join("")}</select>${number("rounds", rounds, 1)}</div>
        <div class="form-group" style="gap:0.8em;">${["staggered", "immobilized", "disoriented", "prone"].map((name) => `<label class="checkbox"><input type="checkbox" name="status" value="${name}" ${plan.statuses.includes(name) && plan.statuses.length === 1 ? "checked" : ""} /> ${escapeHTML(t(`Status.${name}`))}</label>`).join("")}</div>`,
      ok: {
        label: t("Place"),
        callback: (_event, button) => {
          const { elements } = button.form;
          const value = (name) => Math.trunc(Number(elements[name]?.value)) || 0;
          const checked = (name) => [...button.form.querySelectorAll(`input[name=${name}]:checked`)].map((input) => input.value);
          return { who: checked("who"), statuses: checked("status"), dice: Object.fromEntries(DICE.map((field) => [field, nat(value(field))]).filter(([, count]) => count)), defence: value("defence"), soak: value("soak"), strain: value("strain"), wounds: value("wounds"), against: Boolean(elements.against.value), scope: elements.scope.value, life: elements.life.value, rounds: Math.max(1, value("rounds")) };
        },
      },
      rejectClose: false,
    });
    if (!picked || typeof picked !== "object") return { picked: null, plan };
    if (!picked.who.length) {
      ui.notifications.warn(t("Errors.Nobody"));
      return { picked: null, plan };
    }
    return { picked, plan };
  }

  static async _put(actor, source, picked, plan) {
    const lines = [];
    const life = picked.life === "rounds" ? { rounds: picked.rounds } : picked.life === "once" ? { encounter: true } : { [picked.life]: true };
    const scope = { any: ["any"], combat: ["combat"], social: SOCIAL, noncombat: ["noncombat"], named: plan.scope.map(normalize) }[picked.scope] ?? ["any"];
    for (const uuid of picked.who) {
      const who = await fromUuid(uuid.replace(/^actor:/, "")).catch(() => null);
      const target = who instanceof Actor ? who : who?.actor;
      if (!target) continue;
      const done = [];
      const changes = [];
      if (picked.defence) for (const kind of ["melee", "ranged"]) changes.push({ key: `system.stats.defence.${kind}`, type: AE_TYPES.ADD, value: String(picked.defence) });
      if (picked.soak) changes.push({ key: "system.stats.soak.value", type: AE_TYPES.ADD, value: String(picked.soak) });
      const dice = Object.keys(picked.dice).length > 0;
      if (dice || changes.length) {
        await mark(target, { key: `talent-${PREFIX}${slug(source.name)}`, name: source.name, img: IMG, changes, flags: dice ? { textEffect: { dice: picked.dice, scope, against: picked.against, once: picked.life === "once", from: actor.uuid } } : {}, life });
        if (dice) done.push(Object.entries(picked.dice).map(([field, count]) => `${t(`Field.${field}`)} ${count}`).join(", "));
        if (picked.defence) done.push(`${t("Field.defence")} ${picked.defence > 0 ? "+" : ""}${picked.defence}`);
        if (picked.soak) done.push(`${t("Field.soak")} ${picked.soak > 0 ? "+" : ""}${picked.soak}`);
      }
      // what somebody else makes a character suffer is not its choice: Resolve (helpers/talent-upgrades.js)
      const strain = picked.strain > 0 && target.uuid !== actor.uuid ? involuntaryStrain(target, picked.strain).amount : picked.strain;
      if (strain > 0) await chargeStrain(target, strain);
      else if (strain < 0) await recover(target, strainTrack(target, false), -strain);
      if (picked.wounds > 0) await applyToTargetActor(target, { type: "damage", path: `system.stats.${target.type === "vehicle" ? "hullTrauma" : "wounds"}.value`, delta: picked.wounds });
      else if (picked.wounds < 0) await recover(target, target.type === "vehicle" ? "hullTrauma" : "wounds", -picked.wounds);
      if (strain) done.push(t(strain > 0 ? "Suffers.strain" : "Recovers.strain", { count: Math.abs(strain) }));
      if (picked.wounds) done.push(t(picked.wounds > 0 ? "Suffers.wounds" : "Recovers.wounds", { count: Math.abs(picked.wounds) }));
      for (const name of picked.statuses) {
        const status = name === "staggered" ? { key: MARKER.staggered, name: game.i18n.localize("SWFFG.Status.Staggered"), img: "icons/svg/daze.svg" } : { statusId: STATUS[name] };
        await mark(target, { ...status, life: picked.life === "once" || picked.life === "encounter" || picked.life === "session" ? { untilEndOfNextTurn: true } : life });
        done.push(t(`Status.${name}`));
      }
      if (done.length) lines.push(t("Done", { name: who.name, talent: source.name, what: done.join("; ") }));
    }
    return lines.length ? lines : null;
  }

  /** The dice of placed effects around a check, for TalentCombat.situation and TalentMystic.checkExtras. */
  static situation(actor, targets, skill, out) {
    if (!this.enabled) return;
    const key = normalize(skill);
    const fits = (scope) => scope.some((name) => (name === "any" ? true : name === "combat" ? Boolean(skillKind(key)) : name === "noncombat" ? !skillKind(key) : name === key || (SKILL_WORDS[name] !== undefined && key.startsWith(name))));
    const EXTRA = { increase: "difficulty", decrease: "reduceDifficulty" };
    const read = (holder, against, name) => {
      for (const effect of holder?.effects ?? []) {
        const data = effect.flags?.starwarsffg?.textEffect;
        if (!data || effect.disabled || Boolean(data.against) !== against || !fits(data.scope ?? ["any"])) continue;
        for (const [field, count] of Object.entries(data.dice ?? {})) out[EXTRA[field] ?? field] = nat(out[EXTRA[field] ?? field]) + nat(count);
        out.lines.push(t("Line", { talent: effect.name, name, what: Object.entries(data.dice ?? {}).map(([field, count]) => `${t(`Field.${field}`)} ${count}`).join(", ") }));
        if (!data.once) continue;
        const marker = effect.flags.starwarsffg.tool;
        if (against) out.consumeTargets.push({ actorUuid: holder.uuid, key: marker });
        else out.consumeOwn.push(marker);
      }
    };
    read(actor, false, actor.name);
    for (const token of targets ?? []) read(token.actor, true, token.name);
  }

  /* -------------------------------------------- */
  /*  A finished roll                             */
  /* -------------------------------------------- */

  static _rollOf(message) {
    return message?.rolls?.find?.((roll) => roll?.hasFFG && roll.ffg) ?? null;
  }

  static _rollerOf(message) {
    return TalentAutomation.attacker(message);
  }

  /** The skill a card was rolled with. */
  static _skillOf(message) {
    const roll = this._rollOf(message);
    const item = roll?.data?.type === "weapon" ? roll.data.system?.skill?.value : null;
    return normalize(message.flags?.starwarsffg?.check?.skill ?? item ?? roll?.data?.name ?? "");
  }

  /** Talents that change this result, of the roller and of the others this user plays. */
  static changers(message) {
    const roll = this._rollOf(message);
    if (!this.enabled || !roll || message.isContentVisible === false || message.flags?.starwarsffg?.destinyRerolledAs) return [];
    const skill = this._skillOf(message);
    const roller = this._rollerOf(message);
    if (!skill || !roller) return [];
    const out = [];
    const from = (actor, own) => {
      for (const source of this.sources(actor)) {
        readOf(source).changes.forEach((change, index) => {
          if (!change.after || (change.whose === "own") !== own) return;
          if (!change.skills.some((name) => covers(name, skill, change.text))) return;
          if (change.dice.boost || change.dice.setback) return;
          out.push({ actor, source, change, index });
        });
      }
    };
    if (roller.isOwner) from(roller, true);
    const others = new Set(canvas?.tokens?.placeables?.filter((token) => token.actor?.isOwner && token.actor.uuid !== roller.uuid && (!game.user.isGM || token.controlled)).map((token) => token.actor) ?? []);
    if (game.user.character && game.user.character.uuid !== roller.uuid) others.add(game.user.character);
    for (const actor of others) from(actor, false);
    // those with exact numbers of their own (helpers/talent-upgrades.js)
    if (roller.isOwner) for (const fixed of TalentUpgrades.changers(message, roller, skill)) out.push({ actor: roller, source: { name: fixed.name }, change: { text: fixed.text }, fixed });
    return out;
  }

  static async prompt(message) {
    const list = this.changers(message);
    if (!list.length) return;
    const rows = list.map(({ actor, source, change }, index) => `<label style="display:flex;gap:0.5em;align-items:flex-start;"><input type="radio" name="pick" value="${index}" ${index ? "" : "checked"} /><span><strong>${escapeHTML(`${source.name} (${actor.name})`)}</strong><br />${rich(change.text)}</span></label>`).join("");
    const pick = await DialogV2.prompt({
      window: { title: t("MenuEntry") },
      classes: ["dialog", "starwarsffg"],
      position: { width: 480 },
      content: `<div style="display:flex;flex-direction:column;gap:0.5em;max-height:24em;overflow:auto;">${rows}</div>`,
      ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => Number(button.form.elements.pick.value) },
      rejectClose: false,
    });
    const chosen = Number.isInteger(pick) ? list[pick] : null;
    if (!chosen) return;
    const { actor, source, change } = chosen;
    if (chosen.fixed) return this._fixed(message, actor, chosen.fixed);
    const period = TalentUses.frequency({ description: source.text });
    if (period && !(await mayUse(actor, source.name, period))) return;
    const costs = this._costs(actor, source, change.costs);
    if (this._affordable(actor, costs) === false) return;
    let parts = [{ dice: change.dice, remove: change.remove }, ...(change.alt ? [change.alt] : [])];
    if (parts.length > 1) {
      const which = await DialogV2.wait({ window: { title: source.name }, classes: ["dialog", "starwarsffg"], content: `<p>${rich(change.text)}</p>`, buttons: parts.map((part, at) => ({ action: `p${at}`, label: wordy(this._words(part.dice, part.remove)) })), rejectClose: false });
      const at = Number(String(which ?? "").slice(1));
      if (!/^p\d$/.test(String(which))) return;
      parts = [parts[at]];
    }
    const most = Math.max(1, change.per && change.per.kind !== "strain" ? this.amount(actor, change.per, source, this._skillOf(message)) : costs.upTo || 1);
    // several changes of one sentence ("remove [DE] ... or [TH]") are lines of their own; the count is the player's to lower
    const count = most > 1 ? await askCount(source.name, wordy(change.text), most) : 1;
    if (!count) return;
    const changes = Object.fromEntries(Object.entries(parts[0].dice).map(([field, each]) => [field, each * count * (parts[0].remove ? -1 : 1)]));
    try {
      await this._changeRoll(message, changes, actor);
    } catch (err) {
      return void ui.notifications.error(err?.message || String(err));
    }
    const lines = await this._pay(actor, source.name, { strain: costs.upTo ? count : costs.strain, wounds: costs.wounds, destiny: costs.destiny });
    if (period) await stampUse(actor, source.name, period);
    await postLines([t("Changed", { name: actor.name, talent: source.name, what: this._words(Object.fromEntries(Object.entries(changes).map(([field, value]) => [field, Math.abs(value)])), parts[0].remove) }), ...lines], { speaker: ChatMessage.getSpeaker({ actor }), whisperLike: message });
  }

  /** A change whose price and symbols are written in code. */
  static async _fixed(message, actor, { name, text, price, max = 1, strainPer = 0, changes, act }) {
    const count = max > 1 ? await askCount(name, text, max) : 1;
    if (!count) return;
    if (price.destiny) {
      const empty = DestinySession.emptyReason(DestinySession.side(actor));
      if (empty) return void ui.notifications.warn(empty);
    }
    try {
      let line = null;
      if (act) line = await act();
      else {
        const what = changes(count);
        await this._changeRoll(message, what, actor);
        line = t("Changed", { name: actor.name, talent: name, what: Object.entries(what).map(([field, value]) => `${value > 0 ? "+" : ""}${value} ${t(`Field.${field}`)}`).join(", ") });
      }
      const lines = await this._pay(actor, name, { strain: (price.strain ?? 0) + strainPer * count, wounds: 0, destiny: price.destiny ?? 0 });
      await postLines([line, ...lines].filter(Boolean), { speaker: ChatMessage.getSpeaker({ actor }), whisperLike: message });
    } catch (err) {
      ui.notifications.error(err?.message || String(err));
    }
  }

  /** Add or take away symbols of a stored roll. A player's change of somebody else's card goes through the GM. */
  static async _changeRoll(message, changes, actor) {
    if (message.isOwner) return this.changeSymbols(message, changes);
    const gm = game.users.activeGM;
    if (!gm) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
    return gm.query(REWRITE_QUERY, { messageId: message.id, changes, actorUuid: actor.uuid }, { timeout: 10000 });
  }

  /**
   * Change the symbols of a card's roll.
   * @param {ChatMessage} message
   * @param {object} changes  success, failure, advantage, threat, triumph, despair: how many more (negative: fewer)
   */
  static async changeSymbols(message, changes) {
    const rolls = (message._source.rolls ?? []).map((source) => (typeof source === "string" ? source : JSON.stringify(source)));
    const index = rolls.findIndex((source) => {
      try {
        return JSON.parse(source)?.hasFFG;
      } catch (err) {
        return false;
      }
    });
    if (index < 0) throw new Error(t("Errors.NoRoll"));
    const data = JSON.parse(rolls[index]);
    const ffg = { ...(data.ffg ?? {}) };
    const net = (plus, minus, delta) => {
      const value = nat(ffg[plus]) - nat(ffg[minus]) + delta;
      ffg[plus] = Math.max(0, value);
      ffg[minus] = Math.max(0, -value);
    };
    const added = [];
    for (const [field, wanted] of Object.entries(changes)) {
      let count = Math.clamp(Math.trunc(Number(wanted)) || 0, -20, 20);
      if (!SYMBOL[field] || !count) continue;
      if (field === "triumph" || field === "despair") {
        // each counts as a success or a failure as well, as on the die; no more can go than are there
        count = Math.max(count, -nat(ffg[field]));
        ffg[field] = nat(ffg[field]) + count;
        if (field === "triumph") net("success", "failure", count);
        else net("failure", "success", count);
      } else if (field === "success" || field === "failure") net(field, field === "success" ? "failure" : "success", count);
      else if (field === "advantage" || field === "threat") net(field, field === "advantage" ? "threat" : "advantage", count);
      else continue;
      if (count) added.push({ type: field[0].toUpperCase() + field.slice(1), symbol: SYMBOL[field], value: Math.abs(count), negative: count < 0, source: "talent", postRoll: true });
    }
    data.ffg = ffg;
    data.addedResults = [...(Array.isArray(data.addedResults) ? data.addedResults : []), ...added];
    rolls[index] = JSON.stringify(data);
    await message.update({ rolls });
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  static spendOptions(message, { attack = null, roller = null, targetActor = null } = {}) {
    if (!this.enabled || !roller) return [];
    const out = [];
    const skill = this._skillOf(message);
    const flag = message.flags?.starwarsffg?.talentAction;
    const from = (actor, foe) => {
      for (const source of this.sources(actor)) {
        const read = readOf(source);
        const base = baseKey(source.name);
        // the check of the talent itself, or of the one this improves
        const ownCheck = Boolean(flag) && baseKey(flag.talent) === base && flag.actorUuid === actor.uuid;
        read.spends.forEach((spend, index) => {
          if (spend.foe !== foe) return;
          const { text } = spend;
          const named = spend.from.length ? spend.from : [];
          const social = /\bsocial\b/i.test(text);
          const combat = /\b(?:combat check|attack|hit|weapon)\b/i.test(text);
          const that = /\b(?:that|this) skill\b/i.test(text);
          if (foe) {
            if (social && !SOCIAL.includes(skill) && !named.some((name) => covers(name, skill))) return;
            else if (!social && named.length && !named.some((name) => covers(name, skill)) && !(combat && attack)) return;
            else if (!social && !named.length && !attack) return;
          } else if (!ownCheck) {
            // belongs to a check the talent makes, or to its action
            if (read.check || /\b(?:Improved|Supreme)\b/.test(source.name) && !named.length && !social && !combat) return;
            if (named.length ? !named.some((name) => covers(name, skill)) : social ? !SOCIAL.includes(skill) : that ? !(/social|charm/i.test(read.text) ? SOCIAL.includes(skill) : /knowledge/i.test(read.text) ? skill.startsWith("knowledge") : true) : combat ? !attack : false) return;
          }
          const gain = /\bgain (?:additional )?(?:successes|\[SU\])[^.]*?equal to (?:his |their )?ranks?/i.test(text);
          const place = !gain && Boolean(this._placement(actor, source, readOf({ ...source, text: text.replace(/^[^[]*?spends? (?:\[[A-Z]{2}\])+(?:(?:,| or|, or) (?:\[[A-Z]{2}\])+)?/i, "The character uses it") })));
          const period = TalentUses.frequency({ description: text });
          if (period && TalentUses.enabled && TalentUses.used(actor, slug(source.name), period)) return;
          out.push({
            id: `talent-${PREFIX}${slug(source.name)}-${index}`,
            group: "talent",
            title: foe ? `${source.name} (${actor.name})` : source.name,
            description: text,
            costs: spend.costs,
            ...(period ? { max: 1 } : {}),
            automation: gain || place || period ? { type: "tt-spend", actorUuid: actor.uuid, talent: source.name, index, gain, place, period } : null,
          });
        });
      }
    };
    from(roller, false);
    if (targetActor && targetActor.uuid !== roller.uuid) from(targetActor, true);
    return out;
  }

  /** What an option placed on somebody reads like, without the "spends ..." in front of it. */
  static _spendRead(source, index) {
    const text = readOf(source).spends[index]?.text ?? "";
    return readOf({ ...source, text: text.replace(/^[^[]*?spends? (?:\[[A-Z]{2}\])+(?:(?:,| or|, or) (?:\[[A-Z]{2}\])+)?/i, "The character uses it") });
  }

  /**
   * The Place Effect window of a Spend Results option, on the screen of whoever spends: the spend itself is carried out by
   * the GM's client, where nobody is waiting for it.
   * @returns {Promise<?object>} what goes along with the request; null when the window was closed
   */
  static async askSpend(automation) {
    const actor = await fromUuid(automation.actorUuid).catch(() => null);
    const source = actor ? this.sources(actor).find((entry) => entry.name === automation.talent) : null;
    return source ? (await this._ask(actor, source, this._spendRead(source, automation.index))).picked : null;
  }

  static async automate(message, automation, placed = null) {
    const actor = await fromUuid(automation.actorUuid).catch(() => null);
    const source = actor ? this.sources(actor).find((entry) => entry.name === automation.talent) : null;
    if (!source) return null;
    let summary = null;
    if (automation.gain) {
      await this._changeRoll(message, { success: source.rank }, actor);
      summary = t("Gained", { count: source.rank, talent: source.name });
    } else if (automation.place) {
      const read = this._spendRead(source, automation.index);
      const lines = placed ? await this._put(actor, source, placed, this._placement(actor, source, read)) : await this.place(actor, source, read);
      if (!lines) throw new Error(t("Errors.NotPlaced"));
      summary = lines.join(" ");
    }
    if (automation.period && actor.isOwner) await stampUse(actor, source.name, automation.period);
    return { summary };
  }

  /* -------------------------------------------- */
  /*  Chat                                        */
  /* -------------------------------------------- */

  /** What the talent says, on the card of its check. */
  static bindChatMessage(message, html) {
    const flag = message.flags?.starwarsffg?.talentAction;
    if (!flag?.text || !this.handles(flag.key)) return;
    const content = (html?.[0] ?? html)?.querySelector?.(".message-content");
    if (!content || content.querySelector(".ffg-text-talent")) return;
    const details = document.createElement("details");
    details.className = "ffg-talent-use-text ffg-text-talent";
    details.open = true;
    details.innerHTML = `<summary>${escapeHTML(flag.talent)}</summary>${rich(flag.text)}`;
    content.append(details);
  }

  static registerContextMenu() {
    Hooks.on("getChatMessageContextOptions", (_app, options) => {
      const messageOf = (li) => game.messages.get((li?.[0] ?? li)?.dataset?.messageId);
      options.push({
        label: t("MenuEntry"),
        icon: '<i class="fa-solid fa-star-half-stroke"></i>',
        visible: (li) => {
          try {
            return this.changers(messageOf(li)).length > 0;
          } catch (err) {
            CONFIG.logger?.warn?.("Talent texts: could not check a message", err);
            return false;
          }
        },
        onClick: (_event, li) => this.prompt(messageOf(li)),
      });
    });
  }

  static register() {
    CONFIG.queries ??= {};
    CONFIG.queries[REWRITE_QUERY] = async ({ messageId, changes, actorUuid }, { user } = {}) => {
      if (!game.user.isActiveGM) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
      const message = game.messages.get(messageId);
      const actor = await fromUuid(actorUuid).catch(() => null);
      if (!message || !actor || (user && !actor.testUserPermission(user, "OWNER"))) throw new Error(t("Errors.NoRoll"));
      await this.changeSymbols(message, changes);
      return true;
    };
  }
}

