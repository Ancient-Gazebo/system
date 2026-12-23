/**
 * Reads what using a signature ability takes and gives out of its text, as helpers/force-power-text.js does for Force
 * powers: what it costs, how often it may be used, the check it asks for and how long it lasts, with the learned upgrades
 * counted in. The wording is what is read, never the ability's name, so a rewording in a data set changes the automation.
 * Knows nothing of Foundry.
 */

const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, true: 2 };
const DIFFICULTY = { simple: 0, easy: 1, average: 2, hard: 3, daunting: 4, formidable: 5 };
const ADJECTIVE = "simple|easy|average|hard|daunting|formidable";
const NUMBER = "\\d+|one|two|three|four|five|six|an?";
const BOOST = /\[(?:BO|BOOST)\]/gi;
const SETBACK = /\[(?:SE|SETBACK)\]/gi;
/** The order an "Activation" upgrade moves an ability up in. */
export const TIMES = ["action", "maneuver", "incidental", "outOfTurn"];

/** Skill names as the books write them, the longer ones first ("Computers (Hacking)" before "Computers"). */
const SKILL = /Knowledge \([^)]+\)|Piloting \([^)]+\)|Ranged \([^)]+\)|Computers \([^)]+\)|\b(?:Astrogation|Athletics|Charm|Coercion|Computers|Cool|Coordination|Deception|Discipline|Leadership|Mechanics|Medicine|Negotiation|Perception|Resilience|Skulduggery|Stealth|Streetwise|Survival|Vigilance|Brawl|Melee|Lightsaber|Gunnery)\b/g;

const numberOf = (word) => NUMBERS[String(word ?? "").toLowerCase()] ?? (Number(word) || 0);
const count = (text, pattern) => (text.match(pattern) ?? []).length;

/** A description without its markup, its dice tokens left in. */
export function plainText(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/div>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/\[(?:H\d|\/?[BIPU])\]/gi, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&rsquo;|&#0?39;|&#x27;/gi, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** The skills a text names. "Any other Knowledge skill" is "Knowledge". */
export function skillsIn(text) {
  const out = (text.match(SKILL) ?? []).map((name) => name.trim());
  if (/\bany?(?: other)? Knowledge skill/i.test(text)) out.push("Knowledge");
  return [...new Set(out)];
}

/** When it may be used, going by the first thing a text says about it. */
function timeOf(text) {
  const found = /\b(out[- ]of[- ]turn incidental)|\bas (?:an )?(incidental)|\bas (?:a )?(maneuver)|\bas an (action)|\b(action) and spend/i.exec(text);
  if (!found) return null;
  return found[1] ? "outOfTurn" : found[2] ? "incidental" : found[3] ? "maneuver" : "action";
}

/**
 * How long it lasts. `rounds` counts the full rounds after the one it is used in (0: the rest of this one), `turns` the
 * ends of the user's own turns.
 */
function lifeOf(text) {
  let found;
  if (/until the end of the next round/i.test(text)) return { rounds: 1 };
  if ((found = new RegExp(`current round and (${NUMBER}) additional rounds?`, "i").exec(text))) return { rounds: numberOf(found[1]) };
  if ((found = /end of the character's (next|second|third) turn/i.exec(text))) return { turns: { next: 1, second: 2, third: 3 }[found[1].toLowerCase()] };
  if (/for the rest of the round/i.test(text)) return { rounds: 0 };
  if ((found = new RegExp(`\\bnext (${NUMBER}|true) rounds`, "i").exec(text) ?? new RegExp(`\\bfor (${NUMBER}) rounds`, "i").exec(text))) return { rounds: numberOf(found[1]) };
  if (/(?:until the end|(?:for the )?remainder) of the (?:current )?encounter/i.test(text)) return { encounter: true };
  if (/(?:until the end|(?:for the )?remainder) of the (?:current )?(?:game )?session/i.test(text)) return { session: true };
  return null;
}

/**
 * @param {{key: string, name: string, rank: number, text: string}[]} entries  the base ability first (ForcePowers.entries)
 * @returns {{uses: number, destiny: number, time: string, check: ?{difficulty: number, skills: string[], opposed: ?string}, boost: number, removeSetback: number, skills: string[], life: ?object, talks: string[]}}
 */
export function readSignature(entries) {
  const [base, ...upgrades] = entries.map((entry) => ({ name: String(entry.name ?? ""), rank: Math.max(1, Number(entry.rank) || 1), text: plainText(entry.text) }));
  const text = base?.text ?? "";
  const out = { uses: 1, destiny: 0, time: "action", check: null, boost: 0, removeSetback: 0, skills: [], life: lifeOf(text) };

  const price = new RegExp(`\\bspends? (${NUMBER}) destiny points?`, "i").exec(text);
  const full = price ? numberOf(price[1]) : 0;
  out.destiny = full;

  const check = new RegExp(`\\bmake an? (${ADJECTIVE})\\b\\s*(?:\\([^)]*\\)\\s*)?(.+?) check\\b`, "i").exec(text);
  const opposed = /\bmake an opposed (.+?) vs\.? (.+?) check\b/i.exec(text);
  if (check && skillsIn(check[2]).length) out.check = { difficulty: DIFFICULTY[check[1].toLowerCase()], skills: skillsIn(check[2]), opposed: null };
  else if (opposed) out.check = { difficulty: 0, skills: skillsIn(opposed[1]), opposed: skillsIn(opposed[2])[0] ?? null };

  out.time = timeOf(text) ?? (out.check ? "action" : "incidental");
  let step = TIMES.indexOf(out.time);

  for (const { name, rank, text: line } of upgrades) {
    let found;
    if (/^destiny$/i.test(name)) {
      if (/not have to spend/i.test(line)) out.destiny = 0;
      else if ((found = new RegExp(`(${NUMBER}) fewer`, "i").exec(line))) out.destiny = Math.max(0, full - numberOf(found[1]));
      else if ((found = new RegExp(`(${NUMBER}) destiny points?`, "i").exec(line))) out.destiny = Math.min(full, numberOf(found[1]));
    }
    if (/\btwice per (?:game )?session/i.test(line)) out.uses += rank;
    else if (/\b(?:one|an) additional time (?:per|each) (?:game )?session/i.test(line)) out.uses += rank;

    if (/^activation$/i.test(name)) {
      const now = /incidental/i.test(line) ? (/out[- ]of[- ]turn/i.test(line) ? "outOfTurn" : "incidental") : /as a maneuver/i.test(line) ? "maneuver" : null;
      if (now) step = Math.max(step, TIMES.indexOf(now));
    }

    if (/skill check to activate/i.test(line)) {
      if (/\badds?\b/i.test(line)) out.boost += count(line, BOOST) * rank;
      if (/\bremove/i.test(line)) out.removeSetback += count(line, SETBACK) * rank;
    }
    if (out.check && /difficult/i.test(name) && /activate/i.test(line) && (found = new RegExp(`\\b(${ADJECTIVE})\\b`, "i").exec(line))) {
      out.check.difficulty = Math.min(out.check.difficulty, DIFFICULTY[found[1].toLowerCase()]);
    }
    // "may make a Negotiation check instead of a Charm check": what comes before "instead"
    if (/^change skill|^additional skills|^change scale/i.test(name)) out.skills.push(...skillsIn(line.split(/\(?\binstead\b/i)[0].replace(/\breplace .+? with\b/i, "")));

    if (/duration/i.test(name) && out.life && !/per (?:game )?session/i.test(line)) {
      if (/until the end of the encounter/i.test(line)) out.life = { encounter: true };
      else if ((found = new RegExp(`(${NUMBER}) addit\\w+ (?:rounds?|turns?)`, "i").exec(line) ?? new RegExp(`by (${NUMBER}) rounds?`, "i").exec(line))) {
        if (out.life.turns) out.life.turns += numberOf(found[1]) * rank;
        else if (out.life.rounds !== undefined) out.life.rounds += numberOf(found[1]) * rank;
      }
    }
  }
  out.time = TIMES[step];
  if (out.check) out.check.skills = [...new Set([...out.check.skills, ...out.skills])];
  out.skills = [...new Set(out.skills)];
  return out;
}

/** "Unmatched Fortune (reSpecialized) 1.01" -> "unmatchedfortune"; "The Bigger They Are..." -> "thebiggertheyare". */
export function signatureKind(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/\((?:re\s?spec|beta)[^)]*\)/g, "")
    .replace(/\bv?\d+(?:\.\d+)+\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}
