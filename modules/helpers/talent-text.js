/**
 * Reads what a talent, species trait or piece of gear does out of its text, for helpers/text-talents.js: the check it
 * asks for, what using it costs, how often, how long it lasts, the dice it adds to or takes from checks and what its
 * advantage and triumphs may be spent on. Only the wording is read, never the name, so talents of a data set nobody has
 * seen yet are read as well. What is not understood is left out: the text is always shown with the button.
 *
 * Knows nothing of Foundry, as helpers/signature-text.js.
 */
import { plainText, skillsIn } from "./signature-text.js";

const DIFFICULTY = { simple: 0, easy: 1, average: 2, hard: 3, daunting: 4, formidable: 5 };
const ADJ = "simple|easy|average|hard|daunting|formidable";
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, once: 1, twice: 2 };
const NUM = "\\d+|one|two|three|four|five|six|an?";
const SYMBOL = { BO: "boost", SE: "setback", SU: "success", FA: "failure", AD: "advantage", TH: "threat", TR: "triumph", DE: "despair", FO: "force", PR: "proficiency", AB: "ability", DI: "difficulty", CH: "challenge", LI: "light", DA: "dark" };
const LONG = { BOOST: "BO", SETBACK: "SE", SUCCESS: "SU", FAILURE: "FA", ADVANTAGE: "AD", THREAT: "TH", TRIUMPH: "TR", DESPAIR: "DE", FORCE: "FO", FORCEPOINT: "FP", FORCEPIP: "FP", PROFICIENCY: "PR", ABILITY: "AB", DIFFICULTY: "DI", CHALLENGE: "CH", LIGHT: "LI", DARK: "DA" };
const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
const SOCIAL = ["Charm", "Coercion", "Deception", "Leadership", "Negotiation"];
const COMBAT = ["Brawl", "Melee", "Lightsaber", "Ranged: Light", "Ranged: Heavy", "Gunnery"];
/** Skill names as `skillsIn` knows them, for a pattern. */
const RANKED = "Knowledge \\([^)]+\\)|Piloting \\([^)]+\\)|Computers \\([^)]+\\)|Athletics|Charm|Coercion|Computers|Cool|Coordination|Deception|Discipline|Leadership|Mechanics|Medicine|Negotiation|Perception|Resilience|Skulduggery|Stealth|Streetwise|Survival|Vigilance|Brawl|Melee|Lightsaber|Gunnery";
const SYM = "\\[(?:BO|SE|SU|FA|AD|TH|TR|DE|FO|PR|AB|DI|CH|LI|DA)\\]";

const num = (word) => NUMBERS[String(word ?? "").toLowerCase()] ?? (Number(word) || 0);

/** The text as the patterns below expect it: short symbols, one spelling of a skill, no markup. */
export function readable(html) {
  return plainText(html)
    // the codes of homebrew stat blocks: ":boost:", ":forcepip:", ":hard:"
    .replace(/:(simple|easy|average|hard|daunting|formidable):/gi, (all, word) => ` ${word[0].toUpperCase()}${word.slice(1).toLowerCase()} `)
    .replace(/:([a-z]{4,11}):/gi, (all, name) => (LONG[name.toUpperCase()] ? `[${LONG[name.toUpperCase()]}]` : all))
    .replace(/ {2,}/g, " ")
    .replace(/\[([A-Za-z]{4,11})\]/g, (all, name) => (LONG[name.toUpperCase()] ? `[${LONG[name.toUpperCase()]}]` : all))
    .replace(/\[([a-z]{2})\]/g, (all, name) => `[${name.toUpperCase()}]`)
    .replace(/[\u2018\u2019\uFFFD]/g, "'")
    .replace(/\bvs\.\s*/gi, "vs ")
    .replace(/\bversus\b/gi, "vs")
    .replace(/\s+([.,;)])/g, "$1")
    .replace(/\bAssociated Talents?:.*$/i, "")
    .trim();
}

/** Sentences, with where each begins. */
const sentences = (text) => text.split(/(?<=[.!;])\s+(?=[A-Z[(])/).map((part) => part.trim()).filter(Boolean);

/** Symbols in a run ("[BO][BO]") as {boost: 2}. */
function symbols(run) {
  const out = {};
  for (const [, code] of String(run ?? "").matchAll(/\[([A-Z]{2})\]/g)) if (SYMBOL[code]) out[SYMBOL[code]] = (out[SYMBOL[code]] ?? 0) + 1;
  return out;
}

/**
 * What a number depends on: ranks of a talent, ranks in a skill, a characteristic, the Destiny pool.
 * @returns {?{kind: "talent"|"skill"|"characteristic"|"destiny"|"force", name: string}}
 */
let ownName = "";

function sourceIn(text) {
  let found;
  if (/\blight side (?:of the )?destiny points?/i.test(text)) return { kind: "destiny", name: "light" };
  if (/\bdark side (?:of the )?destiny points?/i.test(text)) return { kind: "destiny", name: "dark" };
  if ((found = /\b(?:per rank|ranks?|levels?)\s+(?:of|in|or)\s+(?:the (?!\w+ ?\()|a |their |his )?(.+)$/i.exec(text))) {
    const rest = found[1].trim();
    // the talent's own name may hold any of the words that end one ("In The Know", "By the Book")
    const plain = (value) => value.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9 ]/g, "");
    if (ownName && plain(`${found[0]}`).includes(` ${plain(ownName)}`)) return { kind: "talent", name: ownName };
    if (/^(?:that|a specific|the relevant|the chosen|[\w' ]*original combat) skill/i.test(rest)) return { kind: "skill", name: "that" };
    const skill = skillsIn(rest)[0];
    if (skill && rest.startsWith(skill)) return { kind: "skill", name: /^Melee or Brawl/.test(rest) ? "Melee|Brawl" : skill };
    if (/^Knowledge skill/i.test(rest)) return { kind: "skill", name: "Knowledge" };
    const trait = CHARACTERISTICS.find((name) => rest.startsWith(name));
    if (trait) return { kind: "characteristic", name: trait };
    const name = /^(.+?)(?:\s+(?:from|to|on|times|before|until|each|for|if|when|they|the character|no|then|as|and\b(?! \w+ skill))\b|[.,;)*]|$)/i.exec(rest)?.[1] ?? rest;
    return { kind: "talent", name: name.trim() };
  }
  for (const name of CHARACTERISTICS) if (new RegExp(`\\b${name}\\b`).test(text)) return { kind: "characteristic", name };
  if (/\bforce rating\b/i.test(text)) return { kind: "force", name: "Force Rating" };
  const skill = skillsIn(text)[0];
  return skill ? { kind: "skill", name: skill } : null;
}

/** How much, from the words around some symbols: "[BO] per rank of X", "[SU] equal to ranks in Y", "up to ranks in Z". */
function amountOf(after, before = "") {
  let found = /^\s*(?:each\s+)?per (?:rank|level)\b[^.;]*/i.exec(after);
  if (found) return sourceIn(found[0]);
  found = /\bequal to (?:the (?:number|amount) of |half |the character's |their |his |its |your )*([^.;]*)/i.exec(after) ?? /\b(?:up|no greater) (?:to|than)(?: a number of [^.;]*? equal to)? (?:the character's |their |his )*(ranks? [^.;]*)/i.exec(after);
  if (found) return sourceIn(found[0]);
  found = /\bper rank (?:of|in) [^.;]*/i.exec(after) ?? /\bup to (?:their |his )?ranks? (?:of|in) [^.;]*/i.exec(before);
  return found ? sourceIn(found[0]) : null;
}

/** Whose check, and which: from the words after the dice. */
function scopeOf(words, sentence, again = true) {
  // a skill whose ranks are counted is not the skill rolled
  const clause = words.replace(new RegExp(`\\b(?:ranks?|ranks? or levels?) (?:of|in) (?:the |a |their |his )?(?:${RANKED})`, "g"), "").replace(/\b(?:Computers|Stealth|Melee|Brawl) skill\b/g, "");
  const own = skillsIn(clause);
  const skills = [];
  if (/\bsocial(?: skill)?(?: interaction)? checks?\b|\bsocial check/i.test(clause)) skills.push(...SOCIAL);
  // "Melee combat checks" are those alone
  const combat = clause.replace(/(?<!-)\b(?:Melee|Brawl|Lightsaber|Gunnery|Ranged(?: \((?:Light|Heavy)\))?)(?: \([A-Z]\w+\))?,? combat checks?\b/g, "");
  if (/\bcombat checks?\b|\battacks?\b/i.test(combat)) skills.push(...COMBAT);
  if (/\bKnowledge(?: skill)? checks?\b/.test(clause) && !own.some((name) => name.startsWith("Knowledge"))) skills.push("Knowledge");
  if (/\bPiloting checks?\b/.test(clause) && !own.some((name) => name.startsWith("Piloting"))) skills.push("Piloting");
  if (/\bRanged checks?\b/.test(clause)) skills.push("Ranged");
  if (/\bfear checks?\b/i.test(clause)) skills.push("fear");
  if (/\binitiative\b/i.test(clause)) skills.push("initiative");
  const named = [...new Set([...skills, ...own])];
  // "adds [FA] to the check": which one is said earlier in the sentence
  if (!named.length && again && /\b(?:the|that) (?:check|results?)\b/i.test(clause)) return scopeOf(sentence, sentence, false);
  return named.length ? named : /\bchecks?\b/i.test(clause) || /\bchecks?\b/i.test(sentence) ? ["any"] : [];
}

const SUBJECT_FOE = /\b(?:foes?|opponents?|opponents'|enem(?:y|ies)|adversar(?:y|ies)|NPCs?|attackers?|pursuers|authorities|group|audience|checks? to (?:identify|find|follow|trace|locate|track) (?:the character|him|them|this)|decrypt this)\b/i;
const SUBJECT_ALLY = /\b(?:all(?:y|ies)|crew members?|droids? (?:adds?|grand)|animals?|creature)\b/i;
const AFTER_ROLL = /\bto the results?\b|\bto the check results\b|\bfrom the results\b|\bafter (?:making|failing|succeeding|generating|rolling)\b|\bcancel\b|\bchecks? (?:that|resulting)\b|\bwhen the character makes a successful|\bfails or results\b|\bignore \[/i;

/** The costs a sentence (or the whole text) asks for. */
export function costsOf(text) {
  const out = { strain: 0, strainUpTo: null, strainFlat: false, wounds: 0, destiny: 0, credits: 0, systemStrain: 0 };
  let found = new RegExp(`\\b(?:suffers?|spends?)\\s+(${NUM})\\s+(?:points? of )?(system strain|strain|wounds?)\\b`, "i").exec(text);
  if (found) {
    if (/system/i.test(found[2])) out.systemStrain = num(found[1]);
    else if (/strain/i.test(found[2])) out.strain = num(found[1]);
    else out.wounds = num(found[1]);
  }
  found = /\bsuffers? (?:a number of )?strain (?:up to|no (?:more|greater) than|not exceeding|equal to) ([^.;]*)|\b(?:suffer|spend) (?:a number of )?strain (?:to|up)\b[^.;]*?(?:no greater than|up to) ([^.;]*)/i.exec(text);
  if (found && !out.strain) out.strainUpTo = sourceIn(found[1] ?? found[2]);
  if (/\bspends?(?: a| one| 1)? destiny points?\b|\bflip(?:s|ping)? (?:a|one|1) destiny point/i.test(text) && !/as if (?:a|one) destiny point/i.test(text)) {
    const several = new RegExp(`\\bspends? (${NUM}) destiny points`, "i").exec(text);
    out.destiny = several ? num(several[1]) : 1;
  }
  found = /\bspend (\d+) credits\b/i.exec(text);
  if (found) out.credits = Number(found[1]);
  return out;
}

/** How long what it does lasts, as the `life` of a marker (talent-tactics.js mark). */
export function lifeOf(text) {
  let found;
  if (/\b(?:for|until) (?:the )?(?:rest|remainder|end) of (?:the |this )?(?:current )?(?:game )?session|\bthis session\b|\bmake[^.]* this session/i.test(text)) return { session: true };
  if (/\b(?:for|until) (?:the )?(?:rest|remainder|end) of (?:the |this )?(?:current )?encounter|\bthis encounter\b|\bduring this encounter/i.test(text)) return { encounter: true };
  if (/\bend of (?:the character's|their|his|user's|the user's|your) next turn/i.test(text)) return { untilEndOfNextTurn: true };
  if (/\b(?:start|beginning) of (?:the character's|their|his|the user's|your)? ?next turn|\buntil (?:the character's|their|the user's) next turn/i.test(text)) return { untilNextTurnStart: true };
  if (/\bend of the (?:next|following) round/i.test(text)) return { rounds: 1 };
  if (/\bfor (?:a number of )?rounds equal to|\bnumber of rounds equal to/i.test(text)) return { roundsFrom: sourceIn(/rounds equal to ([^.;]*)/i.exec(text)?.[0] ?? "") };
  if ((found = new RegExp(`\\bfor (${NUM}) rounds?`, "i").exec(text))) return { rounds: num(found[1]) };
  if (/\bend of (?:the|this|their) (?:current )?turn\b|\bthis turn\b/i.test(text)) return { untilEndOfTurn: true };
  if (/\bthis round\b|\bremainder of the round|\bend of the round/i.test(text)) return { thisRound: true };
  if (/\bnext (?:\w+ ){0,4}?(?:check|attack|action)s?\b/i.test(text)) return { once: true };
  return null;
}

/**
 * The dice changes of a text.
 * @returns {{dice: object, per: ?object, choice: boolean, skills: string[], whose: "own"|"foe"|"ally", after: boolean, upTo: boolean, text: string, condition: string, costs: object, minimum: ?number}[]}
 *   `dice` counts are per one of `per`; `remove: true` marks dice taken away
 */
function changesOf(text, attack) {
  const out = [];
  for (const sentence of sentences(text)) {
    // left to the table
    if (/\bMass Combat\b/i.test(sentence)) continue;
    // what symbols are spent on is not something the talent adds by itself
    const lead = /^(?:[^.]*?\b)?(?:may )?spends? (?:\[(?:AD|TR|TH|DE|SU|FP)\])/i.test(sentence);
    const make = /\bmake an? (?:opposed|simple|easy|average|hard|daunting|formidable)\b/i.test(sentence);
    if (lead) continue;
    const verbs = new RegExp(`\\b(adds?|adding|gains?|removes?|suffers?|cancel|ignore|inflicts?)\\s+(?:back\\s+)?(?:an?\\s+)?(?:(automatic|additional|equal number of|number of|up to|choice of|that many|a single)\\s+)*((?:${SYM})+)`, "gi");
    let found;
    while ((found = verbs.exec(sentence))) {
      const rest = sentence.slice(found.index + found[0].length);
      const before = sentence.slice(0, found.index);
      let run = symbols(found[3]);
      const removing = /^(?:remove|cancel|ignore)/i.test(found[1]);
      const other = new RegExp(`^\\s*(?:to [^.]*? )?,? ?or (remove|add) ((?:${SYM})+)`, "i").exec(rest);
      const alternative = new RegExp(`^\\s*(?:or|and\\/ ?or) ((?:${SYM})+)`, "i").exec(rest);
      const tail = other ? rest.slice(other[0].length) : rest;
      const entry = {
        dice: run,
        remove: removing,
        per: amountOf(tail, before) ?? (/\bequal (?:number|amount)|that many/i.test(found[0]) ? { kind: "strain", name: "strain" } : null),
        alt: other ? { dice: symbols(other[2]), remove: /^remove/i.test(other[1]) } : alternative ? { dice: symbols(alternative[1]), remove: removing } : null,
        upTo: /\bup to\b/i.test(found[0]),
        skills: scopeOf(`${rest} ${/\bchecks?\b|\battacks?\b/i.test(rest) ? "" : before}`, sentence),
        whose: whoseOf(before, rest, sentence),
        after: AFTER_ROLL.test(sentence) && !/\bchecks? made\b/i.test(sentence),
        costs: costsOf(sentence),
        life: lifeOf(sentence),
        text: sentence,
        check: make,
      };
      out.push(entry);
      // the other half of "add [BO] or remove [SE]" is read
      if (other) verbs.lastIndex += other[0].length;
    }
    // "Upgrade the ability of ... once", "decrease the difficulty of X once per rank of Y"
    const shift = /\b(upgrades?|downgrades?|decreases?|reduces?|increases?)\s+(?:the\s+)?(?:(ability|difficulty)\s+(?:of|on|to|for|for each)?\s*)?/gi;
    while ((found = shift.exec(sentence))) {
      const rest = sentence.slice(found.index + found[0].length);
      const before = sentence.slice(0, found.index);
      const verb = found[1].toLowerCase().replace(/s$/, "");
      const what = found[2]?.toLowerCase() ?? (/^(?:the )?(?:opponents'?|foes'?|enemies'?) difficulty/i.test(rest) || /difficulty (?:of |on )/i.test(rest.slice(0, 40)) ? "difficulty" : null);
      if (!/\bchecks?\b|\battacks?\b/i.test(rest + before)) continue;
      if (verb === "upgrade" || verb === "downgrade" ? false : what !== "difficulty") continue;
      const field = verb === "upgrade" ? (what === "difficulty" ? "upgradeDifficulty" : "upgrade") : verb === "downgrade" ? (what === "ability" ? "downgradeAbility" : "downgrade") : verb === "increase" ? "increase" : "decrease";
      const per = /\bonce per rank|\bby one level per rank|\bper rank|\btimes? equal to|\bby (?:their |his |the character's )?ranks|\bequal to\b|\bthat many\b|\bas many times/i.test(rest) ? amountOf(` ${rest}`, before) ?? sourceIn(rest) ?? { kind: "strain", name: "strain" } : null;
      const by = new RegExp(`\\bby (${NUM})\\b`, "i").exec(rest) ?? /\b(once|twice)\b/i.exec(rest);
      const minimum = new RegExp(`minimum of (${ADJ})`, "i").exec(rest);
      out.push({
        dice: { [field]: per ? 1 : by ? num(by[1]) || 1 : 1 },
        remove: false,
        per,
        alt: null,
        upTo: false,
        skills: scopeOf(rest, sentence),
        whose: whoseOf(before, rest, sentence),
        after: false,
        costs: costsOf(sentence),
        life: lifeOf(sentence),
        minimum: minimum ? DIFFICULTY[minimum[1].toLowerCase()] : null,
        text: sentence,
        check: make || /\b(?:reduce|decrease|downgrad\w+|upgrad\w+) (?:the |its )?difficulty (?:of (?:the|this|that) check )?(?:once )?per rank/i.test(sentence) || /\bdifficulty (?:decreased|downgraded|reduced)/i.test(sentence),
      });
    }
  }
  return out.filter((entry) => entry.skills.length && !(attack === false && entry.skills.every((name) => COMBAT.includes(name))));
}

/** Whose checks a clause is about. */
function whoseOf(before, rest, sentence) {
  // "may make Melee combat checks against targets at short range ... by adding [SE] to the check"
  if (/\bthe (?:character|user) may make\b[^.;,]*\bchecks?\b[^.;,]*\bby\b[^.;,]*$/i.test(before)) return "own";
  if (/\b(?:targeting|against|targeted by) (?:the character|him|them|the user|themselves|these|those allies)/i.test(rest)) return "foe";
  if (/\bchecks? (?:made )?by (?:foes|enemies|opponents)|\bopponent'?s'? checks?|\bfoes?'? (?:combat |social )?checks?|\bNPC'?s'? (?:skill )?checks?/i.test(rest)) return "foe";
  if (/^(?:their|his|her|its|the character's) (?:\w+ )?attacks against\b/i.test(before)) return "own";
  if (/\bwhen in the (?:character|NPC)'s presence|\ballied (?:droids?|characters?|minions?)\b[^.]*\b(?:adds?|gains?)\b/i.test(sentence)) return "ally";
  if (/\banyone (?:attempting|trying) to\b/i.test(before) || /^\W*to another character's\b|\bto (?:obtain|get) (?:any )?information from (?:this target|the character)|\bto convince the character\b/i.test(rest)) return "foe";
  if (/^(?:[^.]*\b)?(?:other|another) characters?\b[^.]*\b(?:adds?|suffers?|upgrades?)\b/i.test(before + (sentence.slice(before.length).split(" ")[0] ?? ""))) return "foe";
  if (/\btargeting the [A-Z]\w+/.test(rest)) return "foe";
  if (/\bincoming\b|\b(?:that target|made against) (?:the character\b|(?:the )?[A-Z][a-z]+)/.test(rest) && !/\b(?:by|the character|they|he|she) (?:makes?|against (?:foes|enemies|a target))\b/i.test(rest)) return "foe";
  if (/\bwhen targeted by\b|\bwhen (?:a|an) (?:foe|enemy|opponent)\b|\bincoming\b|\bopposing the check|\bchecks? to (?:identify|follow|trace|locate|decrypt|recognize|find)(?:, locate)?(?:,? or identify)? (?:the )?(?:character|him|them|this character)/i.test(sentence)) return "foe";
  if (/\ban? ally'?s?'? (?:\w+ ){0,2}checks?|\bally's\b|\bto (?:an|one) ally|\bmade by (?:an ally|allies|a number of allies)|\ballies(?:'|') /i.test(rest)) return /\bthe character or an(?:y)? ally\b|\bthe character and\b|\bhe or his allies\b/i.test(sentence) ? "own" : "ally";
  // the subject of the verb is the last one named before it
  const subject = [...before.matchAll(/\b(the character|character|officer|they|he|user|allies|ally|foes?|enem(?:y(?!'s)|ies)|opponents?|targets?|adversar(?:y|ies)|NPCs?|droids?|animal|creature|beings?|members?|competitors?|patients?)\b/gi)].pop()?.[1]?.toLowerCase();
  // "each ally within short range who sees them"
  if (/\b(?:all allies|allies|each ally|an ally|ally)\b[^.]*\b(?:adds?|gains?|removes?|may)\s*$/i.test(before) && !/\bcharacter\b/i.test(before)) return "ally";
  if (!subject || /character|officer|user|^they$|^he$/.test(subject)) return "own";
  if (/^all/.test(subject)) return /\b(?:the )?character and (?:his |their )?(?:all |an )?all(?:y|ies)|\ballies and the character/i.test(sentence) ? "own" : "ally";
  if (/droid|animal|creature|patient/.test(subject) || (/target/.test(subject) && SUBJECT_ALLY.test(sentence))) return "ally";
  if (/target/.test(subject) && /\b(?:when|while|if)\b[^,]*target/i.test(before)) return "own";
  return SUBJECT_FOE.test(subject) || /target|member|being|compet/.test(subject) ? "foe" : "own";
}

/** The check a text asks for. */
function checkOf(text) {
  const sentence = sentences(text).find((part) => /\b(?:makes?|making|perform(?:s|ing)?|succeed(?:s|ing)? at|attempt|with|is|be)\b[^.]*\bchecks?\b/i.test(part) && (new RegExp(`\\b(?:${ADJ})\\b[^.]*?\\bcheck`, "i").test(part) || /\bopposed\b[^.]*\bcheck/i.test(part) || /difficulty of (?:the|this) check/i.test(text))) ?? "";
  if (!sentence) return null;
  // "a foe must make": somebody else's check
  if (/\b(?:[Oo]bservers?|(?:[Aa]ny|[Aa]n?|[Ee]ach|[Oo]ther|[Aa]ll) (?:other |enemy |engaged )?(?:characters?|targets?|enem(?:y|ies)|opponents?|individuals?|organics?)\b[^.,]*?) (?:must|may|can|has to|have to) make\b/.test(sentence.split(/\bchecks?\b/)[0])) return null;
  if (/\b(?:they|foe|opponent|character|target|who) (?:must|has to|have to) make\b|\beach time another character/i.test(sentence) && !/\bthe character must make/i.test(sentence)) {
    if (!/\baction[;,:]? ?(?:and |to )?make|take\b[^.]*action/i.test(sentence.split(/must make/i)[0])) return null;
    return null;
  }
  const out = { skills: [], difficulty: null, opposed: null, characteristic: null, less: null, ask: null };
  let found = /\bopposed (.+?) (?:skill )?(?:vs|against) (?:a |the target's )?(.+?) (?:skill )?check/i.exec(sentence);
  if (found) {
    out.skills = skillsIn(found[1]);
    out.opposed = skillsIn(found[2]);
    if (!out.opposed.length) return null;
  } else if ((found = /\bopposed (.+?) (?:skill )?check/i.exec(sentence))) {
    out.skills = /\bsocial\b/i.test(found[1]) ? [...SOCIAL] : skillsIn(found[1]);
    // what usually opposes it (helpers/opposed-check.js)
    out.opposed = [];
  } else {
    found = new RegExp(`\\b(${ADJ})\\b\\s*(?:\\([^)]*\\)\\s*)?(?:difficulty\\s+)?(.*?)\\bchecks?\\b`, "i").exec(sentence);
    if (found) {
      out.difficulty = DIFFICULTY[found[1].toLowerCase()];
      out.skills = skillsIn(found[2]);
      if (!out.skills.length && /\bKnowledge\b/.test(found[2])) out.skills = ["Knowledge"];
      if (!out.skills.length && /\bPiloting\b/.test(found[2])) out.skills = ["Piloting"];
      if (!out.skills.length && /\bsocial\b/i.test(found[2])) out.skills = [...SOCIAL];
      // "or Vigilance check" after the first one
      const more = /^\s*(?:,|or)[^.]*?\bcheck/i.exec(sentence.slice(found.index + found[0].length));
      if (more) out.skills.push(...skillsIn(more[0]));
      if (/\bEducation\b/.test(found[2]) && !out.skills.length) out.skills = ["Knowledge (Education)", "Knowledge"];
      const which = new RegExp(`\\b(?:Melee|Brawl|Lightsaber) \\((${CHARACTERISTICS.join("|")})\\)`).exec(found[2]);
      if (which) out.characteristic = which[1];
    } else {
      out.skills = skillsIn(sentence.slice(0, sentence.search(/\bcheck/i) + 5)).slice(0, 3);
    }
  }
  if (!out.skills.length) return null;
  if (out.difficulty === null && !out.opposed) {
    const depends = /difficulty of (?:the|this) check (?:is |equals? )(?:equal to )?([^.]*)/i.exec(text);
    if (!depends) return null;
    out.ask = depends[1].trim();
    out.difficulty = 2;
  }
  const less = /\b(?:reduce|decrease|downgrade)[sd]?(?: the)? difficulty(?: of (?:the|this|that) check)?(?: once)? per ranks? of ([^.,;]+)|\bdifficulty (?:is )?(decreased|downgraded|reduced) (?:once )?(?:per |by )?(?:ranks?|rank) of ([^.,;)]+)/i.exec(text);
  if (less) out.less = { talent: (less[1] ?? less[3]).replace(/\s+(?:the character possesses|to have\b.*|targeting\b.*)$/i, "").trim(), downgrade: /downgrad/i.test(less[0]) };
  out.skills = [...new Set(out.skills)];
  return out;
}

/** Strain and wounds suffered or recovered, defence and soak gained, and conditions, for the ones it is put on. */
function placedOf(text) {
  const out = { strain: null, wounds: null, defence: null, soak: null, statuses: [] };
  for (const sentence of sentences(text)) {
    if (/^(?:[^.]*?\b)?(?:may )?spends? (?:\[(?:AD|TR|TH|DE)\])/i.test(sentence)) continue;
    let found = /\b(suffers?|inflicts?|recovers?|heals?|removes?|causes?) (?:an? )?(?:additional )?(?:(\d+|one|two|three|four|five) (?:additional )?(strain|wounds?)|(strain|wounds?) equal to ([^.;]*))/i.exec(sentence);
    // the character's own price is read by costsOf
    const theirs = found && (!/^suffer/i.test(found[1]) || /\b(?:foes?|enem(?:y|ies)|opponents?|targets?|adversar(?:y|ies)|ally|allies|they each|beings?|minions?)(?: within [\w ]+?| who [\w ]+?| affected)?(?: must| may| also| then| immediately| each)* $/i.test(sentence.slice(0, found.index)));
    if (theirs) {
      const field = /strain/i.test(found[3] ?? found[4]) ? "strain" : "wounds";
      const sign = /^(?:recover|heal|remove)/i.test(found[1]) ? -1 : 1;
      out[field] ??= { sign, count: found[2] ? num(found[2]) : 1, per: found[5] ? sourceIn(`equal to ${found[5]}`) : null };
    }
    found = /\b(?:increases?|gains?|grants?|adds?|\+)[^.;]*?\b(defen[cs]e|soak)\b[^.;]*/i.exec(sentence);
    if (found && !/\bnot (?:gain|increase)/i.test(sentence)) {
      const amount = /\+?(\d+)\b|\bby (one|two|three)\b/i.exec(found[0]);
      out[/soak/i.test(found[1]) ? "soak" : "defence"] ??= { sign: 1, count: amount ? num(amount[1] ?? amount[2]) : 1, per: /\b(?:equal to|per rank)\b/i.test(found[0]) ? sourceIn(found[0]) : null };
    }
    for (const [status, pattern] of [["staggered", /\bstagger(?:s|ed)?\b/i], ["immobilized", /\bimmobiliz(?:e|es|ed)\b/i], ["disoriented", /\bdisorient(?:s|ed)?\b/i], ["prone", /\b(?:knock(?:s|ed)?|fall|are|be) prone\b/i]]) if (pattern.test(sentence) && !out.statuses.includes(status)) out.statuses.push(status);
  }
  return out;
}

/** When it may be used: the talent's own activation is asked first, then the words. */
function timeOf(text, activation) {
  const act = String(activation ?? "").toLowerCase();
  const found = /\bas (?:an )?(out[- ]of[- ]turn) (?:incidental)|\b(?:as an?|perform(?:s|ing)?(?: the| an?)? [^.]{0,40}?|take(?:s)?(?: an?| the)? [^.]{0,40}?)\s*(incidental|maneuver|action)\b/i.exec(text);
  if (/out[- ]of[- ]turn|oot/i.test(act)) return "outOfTurn";
  if (/maneuver/.test(act)) return "maneuver";
  if (/incidental/.test(act)) return "incidental";
  if (/action/.test(act) && !/passive|activ(?:e|ation)$/.test(act)) return "action";
  if (found) return found[1] ? "outOfTurn" : found[2].toLowerCase();
  return null;
}

/** "spend [AD][AD] or [TR] to do something": what the roll card may offer. */
function spendsOf(text) {
  const out = [];
  const pattern = /\bspends?\s+((?:\[(?:AD|TR|TH|DE)\])+)(?:\s*(?:,|or|,\s*or)\s*((?:\[(?:AD|TR|TH|DE)\])+))?((?:[^.;[]|\[(?!AD\]\[AD\]|TR\] (?:to|from)))*)/gi;
  for (const sentence of sentences(text)) {
    for (const found of sentence.matchAll(pattern)) {
      const costs = { ...symbols(found[1]), ...symbols(found[2]) };
      const rest = found[3].trim().replace(/^\(?(?:on|of)\b/i, "");
      if (!Object.keys(costs).length || rest.length < 6) continue;
      out.push({ costs, text: sentence, from: /\binitiative\b/i.test(sentence) ? ["Cool", "Vigilance"] : /\bthat foe\b/i.test(sentence) && out.length ? out.at(-1).from : skillsIn(/\b(?:from|when making|when he makes|when they make) (?:an? |the |his |their )?(.*?checks?)\b/i.exec(sentence)?.[1] ?? ""), foe: /\bfrom (?:an? |the )?(?:foe|opponent|attack|enem)|\bfoe's\b|\bfrom foes|\bopponent's\b|\btargeting (?:them|him|the character)|^when targeted by|\bincoming\b/i.test(sentence) || (Boolean(costs.threat || costs.despair) && !/\bGM\b|Game Master/i.test(sentence)) });
    }
  }
  return out;
}

/**
 * Read a text.
 * @param {{text: string, activation?: string}} talent
 */
export function readTalent({ name = "", text: html, activation = "" }) {
  const text = readable(html);
  ownName = String(name).replace(/\s*\((?:improved|imp|supreme|sup)\)|\*/gi, "").trim();
  const check = checkOf(text);
  const changes = changesOf(text);
  const costs = costsOf(text.replace(/\bmay spend 1 destiny point\b[^.]*\binstead\b/i, ""));
  return {
    text,
    check,
    time: timeOf(text, activation) ?? (check ? "action" : null),
    costs,
    life: lifeOf(text),
    changes: changes.map((change) => ({ ...change, life: change.life ?? lifeOf(text) })),
    spends: spendsOf(text),
    placed: placedOf(text),
    conflict: /\bConflict\b/.test(text),
  };
}
