/**
 * What a Force power's text says it costs. No imports, so it can be read (and tested) on its own.
 *
 * The wording is the books' and the reSpec's own and is regular: "Spend [FP][FP] to ...", "the user may spend a
 * [FP] ...", "commit [FO][FO] ...", "suffer 3 strain to ...", "spend a Destiny Point to ...", "Once per session ...",
 * "The user may activate this multiple times". A text can hold several uses (Heal / Harm, "Additionally, ... spend
 * [FP][FP] to ..."): each is an option, with the sentences that belong to it.
 */

const NUMBER = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };
const LIMITS = [
  ["session", /once per (?:game )?session/i],
  ["encounter", /once per encounter/i],
  ["round", /once per round/i],
];
// "any number of [FP]", "[FP] equal to the severity", "for every [FP] spent this way": paid one activation at a time
const REPEAT = /multiple times|any number (?:of|or) times|may do so (?:any|as many)|each time|\[FP\] (?:equal to|spent (?:in )?this way)|\bin this way up to\b/i;
const NO_REPEAT = /(?:may|can) ?not (?:be )?activated?[^.]*multiple times|may not be activated multiple times/i;
const EACH_SYMBOL_ONCE = /only (?:be added once|one of each symbol)|one of each symbol/i;
/** Words that end in a colon at the start of a line but name no choice. */
const NOT_A_LABEL = /ongoing effect|special rule|power gains|options|following/i;

const POINTS = /(?<!without )\b(?:spend(?:s|ing)?|send|uses?) (an? |one |one or more |any number of |additional |an additional )?((?:\[FP\]\s*)+|(?<=\bspend )\[FO\]|(?:\d+|one|two|three|four|an?) force points?\b)/gi;
const DICE = /(?<!not )(?<!ceases )(?<!still )(?<!while )(?<!to )(?<!that )(?<!\bcannot [^.]*)\bcommit(?:ting)? (an? |one |one or more |a number of |additional |an additional |one additional )?((?:\[FO\]\s*)+|(?:\d+|one|two|three|four|an?) force (?:die|dice)\b)/gi;
const STRAIN = /(?:\b(?:user|character|they|you) (?:may |must |can )?|, |^)(?:suffer|spend|take)s? (\d+) strain (?:(?:as an incidental )?to\b|and commit)/i;
/** "The user gains 1 Conflict." as a sentence of its own: no condition attached. */
const CONFLICT = /(?:^|[.;] )the user (?:gains|suffers) (\d+) conflict\s*(?:\.|$)/i;
const DESTINY = /\bspend(?:s|ing)? (?:a|one|1) destiny point\b/i;

// failure and threat go on a foe's check, never on the user's own roll
const SYMBOL = String.raw`\[(?:SU|AD|TR)\]`;
const ADDS = new RegExp(
  String.raw`\b(?:add|gain)s? (?:an additional )?((?:${SYMBOL})+)(?: (or|and\/or|and) ((?:${SYMBOL})+))?,? (?:to|on) (?:the (?!next|first|target|foe|ally)|their |a combined |an? (?!next)|this )[^.;]*?\b(?:check|results?|roll)\b`,
  "i"
);

/**
 * A stored description as lines of plain text that keep the dice tokens ([FP], [SU], ...). Safe to put in markup.
 * @param {string} html
 * @returns {string[]}
 */
export function powerLines(html) {
  return String(html ?? "")
    .replace(/\[(?:P|BR)\]|<br\s*\/?>|<\/(?:p|div|li|h[1-6])>/g, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/\[\/?(?:B|b|I|i|H[1-6]|h[1-6])\]/g, "")
    .replace(/:forcepip:|\[FORCEPOINT\]/gi, "[FP]")
    .replace(/\[FORCE\]/gi, "[FO]")
    .replace(/&nbsp;/g, " ")
    .replace(/</g, "&lt;")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const amount = (text) => {
  const tokens = (text.match(/\[F[PO]\]/g) ?? []).length; // one text says "spend [FO]" for a pip
  if (tokens) return tokens;
  const word = text.trim().split(" ")[0].toLowerCase();
  return NUMBER[word] ?? (Number(word) || 0);
};

const tokensOf = (text) => {
  const out = {};
  for (const [, code] of String(text ?? "").matchAll(/\[(SU|AD|TR)\]/gi)) out[code.toUpperCase()] = (out[code.toUpperCase()] ?? 0) + 1;
  return out;
};

const limitOf = (text) => LIMITS.map(([kind, re]) => ({ kind, at: text.search(re) })).filter((entry) => entry.at >= 0).sort((a, b) => a.at - b.at)[0]?.kind ?? null;

const sentencesOf = (line) => line.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)|[^.!?]*[.!?]+\S*/g)?.map((part) => part.trim()).filter(Boolean) ?? [];

/** The costs a sentence names, each with where it stands. */
function costsIn(sentence) {
  const out = [];
  for (const match of sentence.matchAll(POINTS)) out.push({ at: match.index, points: amount(match[2]), dice: 0, more: /more|additional|any number/i.test(match[1] ?? "") });
  for (const match of sentence.matchAll(DICE)) {
    // "additional [FO]" is any number of them; "one additional [FO]" is one, once
    const variable = /more|number of|^additional/i.test(match[1] ?? "");
    out.push({ at: match.index, points: 0, dice: amount(match[2]), variable, more: /(?<!one )additional/i.test(match[1] ?? "") });
  }
  out.sort((a, b) => a.at - b.at);
  const strain = Number(STRAIN.exec(sentence)?.[1]) || 0;
  const destiny = DESTINY.test(sentence) ? 1 : 0;
  if (!out.length && (strain || destiny)) out.push({ at: 0, points: 0, dice: 0 });
  if (out.length) Object.assign(out[0], { strain, destiny });
  return out;
}

/** What an option adds to the check it is rolled with: one entry per choice ("[SU] or [AD]" is two). */
function symbolsIn(text) {
  const match = ADDS.exec(text);
  if (!match) return [];
  if (match[2] && /or/i.test(match[2])) return [tokensOf(match[1]), tokensOf(match[3])];
  return [tokensOf(`${match[1]}${match[3] ?? ""}`)];
}

/**
 * @param {string} html  a Force power's or an upgrade's description
 * @returns {{lines: string[], group: "spend"|"commit"|"passive", options: object[]}} an option is
 *   `{label, text, card (the text an activation shows), points, dice, variable, strain, destiny, conflict, limit, repeat, symbols, eachOnce, effects}`
 */
export function parsePower(html) {
  const lines = powerLines(html);
  const whole = lines.join(" ");
  const options = [];
  for (const line of lines) {
    const named = /^([A-Z][^:.[\]]{1,34}):\s*(\S.*)$/.exec(line);
    const label = named && !NOT_A_LABEL.test(named[1]) ? named[1].trim() : null;
    const found = [];
    const lead = [];
    for (const sentence of sentencesOf(named ? named[2] : line)) {
      const costs = costsIn(sentence);
      // "The user may commit additional [FO] to sustain additional objects": more of the same, not another use
      const again = costs.length === 1 && costs[0].dice > 0 && costs[0].more && found.some((option) => option.dice);
      if (!costs.length || again) {
        if (!found.length) lead.push(sentence);
        else {
          found.at(-1).text += ` ${sentence}`;
          if (again) found.at(-1).repeat = true;
        }
        continue;
      }
      costs.forEach((cost, index) => {
        // several costs in one sentence: each from its own words on
        const start = index ? sentence.lastIndexOf(",", cost.at) + 1 || cost.at : 0;
        const next = costs[index + 1];
        const end = next ? sentence.lastIndexOf(",", next.at) + 1 || next.at : sentence.length;
        // part of a sentence says too little on its own: its card shows the whole line
        found.push({ ...cost, sentence, part: costs.length > 1, text: sentence.slice(start, end).replace(/^(?:and|or) /, "").replace(/,$/, "").trim() });
      });
    }
    if (found.length && lead.length) found[0].text = `${lead.join(" ")} ${found[0].text}`;
    for (const option of found) {
      // "Once per session, make a check ... On success, spend [FP]": the limit stands in the sentences before the cost,
      // unless the cost is for something extra ("Additionally, ...")
      const limit = limitOf(option.sentence) ?? (/\badditional/i.test(option.sentence) ? null : limitOf(lead.join(" ")));
      const scope = found.length > 1 ? option.text : line;
      options.push({
        label,
        text: option.text,
        card: option.part ? line : option.text,
        points: option.points,
        dice: option.dice,
        variable: !!option.variable,
        strain: option.strain ?? 0,
        destiny: option.destiny ?? 0,
        conflict: Number(CONFLICT.exec(option.text)?.[1]) || 0,
        limit,
        repeat: !!option.repeat || !!option.more || EACH_SYMBOL_ONCE.test(whole) || (NO_REPEAT.test(scope) ? false : REPEAT.test(scope) || (!NO_REPEAT.test(whole) && REPEAT.test(whole))),
        symbols: symbolsIn(option.text),
        eachOnce: EACH_SYMBOL_ONCE.test(whole),
        effects: targetEffects(option.text),
      });
    }
  }
  // "choose Heal or Harm, then commit one or more [FO]:" above a line for each: one use per line
  if (options.length === 1 && !options[0].label) {
    const lead = lines.findIndex((line) => /:$/.test(line) && line.includes(options[0].text));
    const halves = lead < 0 ? [] : lines.slice(lead + 1).map((line) => /^([A-Z][^:.[\]]{1,34}):\s*(\S.*)$/.exec(line)).filter((named) => named && !NOT_A_LABEL.test(named[1]));
    if (halves.length > 1) {
      const [option] = options.splice(0);
      for (const [, name, text] of halves) {
        const conflict = new RegExp(`\\b${name.trim()}, (?:they|the user) (?:suffers?|gains?) (\\d+) conflict`, "i").exec(whole);
        options.push({ ...option, label: name.trim(), text, card: text, conflict: Number(conflict?.[1]) || option.conflict });
      }
    }
  }
  // one use only: its card shows everything the upgrade says
  if (options.length === 1) options[0].card = options[0].text = lines.join("\n");
  const group = options.some((option) => option.points || option.strain || option.destiny) ? "spend" : options.length ? "commit" : "passive";
  return { lines, group, options };
}

/** "Battle Meditation (Respec)" -> "battlemeditation", "Protect_Unleash" -> "protectunleash". */
export const powerKind = (name) => plain(String(name ?? "").replace(/\((?:re)?spec\w*\)|basic power/gi, ""));
const plain = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Whether an upgrade may be activated several times on one check, where its text does not say so but the reSpecialized
 * rules' design documents do ("Repeatable" / "Non-Repeatable" on every upgrade), by power and upgrade name.
 */
const REPEATS = {
  endure: { magnitudeimproved: false },
  healharm: { duration: true },
  imbueexhaust: { durationimproved: true },
  influence: { range: true },
  seek: { magnitude: true, strength: true },
  sense: { range: true },
  suppress: { totalsuppression: true },
};

/**
 * What a power's texts leave unsaid about repeating an upgrade. The books' own powers never mention it in their short
 * texts: their Range, Magnitude and Strength may be activated several times.
 * @param {string} power
 * @param {string} name     the upgrade's
 * @param {string} text     the upgrade's
 * @param {boolean} silent  no text of this power says "multiple times"
 * @returns {?boolean} null: what the text itself says stands
 */
export function repeatRule(power, name, text, silent) {
  const upgrade = plain(name);
  const known = REPEATS[powerKind(power)]?.[upgrade];
  if (known !== undefined) return known;
  const stock = (silent && !/\((?:re)?spec/i.test(power)) || /upgrades? purchased/i.test(text);
  return stock && /^(?:range|magnitude|strength)/.test(upgrade) ? true : null;
}

/** Powers with two sides, one of which a single power check is about. */
const SIDES = {
  battlemeditation: ["unify", "isolate"],
  ebbflow: ["ebb", "flow"],
  healharm: ["heal", "harm"],
  imbueexhaust: ["imbue", "exhaust"],
  protectunleash: ["protect", "unleash"],
  valorhorrify: ["valor", "horrify"],
};

/** The side of its power an option's label names ("Heal"), or null. */
export function sideOf(power, label) {
  const side = plain(label);
  return SIDES[powerKind(power)]?.includes(side) ? side : null;
}

/** Words of an option's text that only the pips of one side answer to. */
export const mentionsSide = (text) => /\[(?:DA|LI)(?:RK|GHT)?\]/i.test(String(text ?? ""));

/**
 * What an option does that the system can do for the roller, from its text. Values are figures or names of figures
 * ("Intellect", "force") for the caller to look up.
 * @param {string} text
 * @returns {object[]} `{type: "status"|"wounds"|"strain", mode: "suffer"|"recover", stat, status}`
 */
export function targetEffects(text) {
  const out = [];
  const said = String(text ?? "").replace(/\s+/g, " ");
  const stat = String.raw`(?:the user's |the user’s |their |the character's )?(force rating|brawn|agility|intellect|cunning|willpower|presence)`;
  const add = (entry) => {
    if (!out.some((other) => other.type === entry.type && other.mode === entry.mode && other.status === entry.status)) out.push(entry);
  };
  if (/\bimmobilizes? (?:a |one |the )?(?:target|foe|character|enemy)/i.test(said)) add({ type: "status", status: "immobilized" });
  for (const [, what, name] of said.matchAll(new RegExp(String.raw`\bheals?(?: or inflicts?)? (?:a |an additional )?(?:number of )?(wounds|strain) equal to ${stat}`, "gi"))) {
    add({ type: what.toLowerCase(), mode: "recover", stat: name.toLowerCase() });
  }
  for (const [, what, name] of said.matchAll(new RegExp(String.raw`\binflicts? (?:a |an additional )?(?:number of )?(wounds|strain)(?: \([^)]*\))? equal to ${stat}`, "gi"))) {
    add({ type: what.toLowerCase(), mode: "suffer", stat: name.toLowerCase() });
  }
  const targets = new RegExp(String.raw`\btargets? (suffer or recover|suffers?|recovers?|heals?) (?:a |an additional )?(?:number of )?(wounds|strain) equal to ${stat}`, "i").exec(said);
  if (targets) {
    if (/suffer/i.test(targets[1])) add({ type: targets[2].toLowerCase(), mode: "suffer", stat: targets[3].toLowerCase() });
    if (/recover|heal/i.test(targets[1])) add({ type: targets[2].toLowerCase(), mode: "recover", stat: targets[3].toLowerCase() });
  }
  return out;
}

/** What committed dice do for the user's own figures while they stay committed. */
export function commitEffects(text) {
  const said = String(text ?? "").replace(/\s+/g, " ");
  const raised = /\bincreases? (?:their|his|her|the user's) (Brawn|Agility|Intellect|Cunning|Willpower|Presence)(?: characteristics?)? by (\d|one)/i.exec(said);
  if (raised) return { characteristic: raised[1][0].toUpperCase() + raised[1].slice(1).toLowerCase(), amount: Number(raised[2]) || 1 };
  const skills = /\bupgrades? the ability of (?:all )?([A-Z][A-Za-z: ()]*?(?: and [A-Z][A-Za-z: ()]*?)?) checks once/.exec(said);
  if (skills) return { skills: skills[1].split(/ and /).map((name) => name.trim()), amount: 1 };
  return null;
}
