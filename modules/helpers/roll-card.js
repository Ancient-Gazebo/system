/**
 * The neon look of a roll card: each die drawn with the face it shows, then every symbol of the roll in one line, those
 * that cancelled each other out greyed, then what is left. Each user picks it or the older pictures (`rollCardLook`);
 * the card's other parts (weapon, buttons, Spend Results) are the same in both.
 *
 * What the line shows is worked out backwards. The dice say which symbols were rolled; `roll.ffg` says what the roll came
 * to. The difference is what was added since: fixed results, Bond Invocations, talents that rewrite the stored roll. So
 * the line always adds up to the result, whoever changed it.
 *
 * The idea is Sasmira's (starwarsffg fork, MIT licence), after Space Opera UI's dice.
 */
import PopoutEditor from "../popout-editor.js";

const SETTING = "rollCardLook";
const RHOMB = "24,2 46,24 24,46 2,24";
const SQUARE = "7,7 41,7 41,41 7,41";
const HEX = "24,2.5 43,13.25 43,34.75 24,45.5 5,34.75 5,13.25";
const DICE = {
  p: { kind: "proficiency", points: HEX, table: "PROFICIENCY_RESULTS" },
  a: { kind: "ability", points: RHOMB, table: "ABILITY_RESULTS" },
  b: { kind: "boost", points: SQUARE, table: "BOOST_RESULTS" },
  c: { kind: "challenge", points: HEX, table: "CHALLENGE_RESULTS" },
  i: { kind: "difficulty", points: RHOMB, table: "DIFFICULTY_RESULTS" },
  s: { kind: "setback", points: SQUARE, table: "SETBACK_RESULTS" },
  f: { kind: "force", points: HEX, table: "FORCE_RESULTS" },
};
const CODE = { triumph: "[TR]", success: "[SU]", advantage: "[AD]", despair: "[DE]", failure: "[FA]", threat: "[TH]", light: "[LI]", dark: "[DA]" };

const n = (value) => Math.max(0, Math.trunc(Number(value) || 0));
/** The glyph of a symbol, in the dice theme of this user. */
const glyph = (symbol) => PopoutEditor.replaceDiceSymbols(CODE[symbol]);

/** The symbols on a face. A triumph counts as a success too (a despair as a failure), and shows as itself alone. */
function faceSymbols(face) {
  const count = {
    triumph: n(face?.triumph), success: Math.max(0, n(face?.success) - n(face?.triumph)), advantage: n(face?.advantage),
    despair: n(face?.despair), failure: Math.max(0, n(face?.failure) - n(face?.despair)), threat: n(face?.threat),
    light: n(face?.light), dark: n(face?.dark),
  };
  return Object.entries(count).flatMap(([symbol, times]) => Array(times).fill(symbol));
}

/**
 * Every symbol of a roll, and which of them cancelled out.
 * @param {string[]} rolled  the symbols on the dice
 * @param {object} ffg       the roll's net results
 * @returns {{symbol: string, cancelled: boolean}[][]} by group: success and failure, advantage and threat, Force
 */
export function resultLine(rolled, ffg = {}) {
  const count = Object.fromEntries(Object.keys(CODE).map((symbol) => [symbol, 0]));
  for (const symbol of rolled) count[symbol] += 1;
  // those two are never cancelled, so the result has them all
  count.triumph = n(ffg.triumph);
  count.despair = n(ffg.despair);
  count.light = n(ffg.light);
  count.dark = n(ffg.dark);
  /** One side against the other; the strong symbols stand first. */
  const against = (good, bad, net, strongGood = [], strongBad = []) => {
    const added = net - (count[good] + strongGood.length - count[bad] - strongBad.length);
    const plus = [...strongGood, ...Array(count[good] + Math.max(0, added)).fill(good)];
    const minus = [...strongBad, ...Array(count[bad] + Math.max(0, -added)).fill(bad)];
    const gone = Math.min(plus.length, minus.length);
    // of a triumph only the success it comes with is cancelled: it still counts, so it is never greyed (nor a despair)
    const mark = (list) => list.map((symbol, index) => ({ symbol, cancelled: index >= list.length - gone && [good, bad].includes(symbol) }));
    return [...mark(plus), ...mark(minus)];
  };
  const net = (good, bad) => (Number(ffg[good]) || 0) - (Number(ffg[bad]) || 0);
  return [
    against("success", "failure", net("success", "failure"), Array(count.triumph).fill("triumph"), Array(count.despair).fill("despair")),
    against("advantage", "threat", net("advantage", "threat")),
    ["light", "dark"].flatMap((symbol) => Array(count[symbol]).fill({ symbol, cancelled: false })),
  ].filter((group) => group.length);
}

export default class RollCard {
  static registerSettings() {
    game.settings.register("starwarsffg", SETTING, {
      name: "SWFFG.RollCard.Name",
      hint: "SWFFG.RollCard.Hint",
      scope: "client",
      config: true,
      default: "pictures",
      type: String,
      choices: { pictures: "SWFFG.RollCard.Pictures", neon: "SWFFG.RollCard.Neon" },
      // the log is drawn once; what is in it follows
      onChange: () => ui.chat?.render?.({ force: true }),
    });
  }

  static get neon() {
    return game.settings.get("starwarsffg", SETTING) === "neon";
  }

  /** @returns {?{kind: string, symbols: string[], html: string}} a die with its face, null for an ordinary die */
  static die(term, result) {
    const type = DICE[term?.constructor?.DENOMINATION];
    if (!type) return null;
    const face = CONFIG.FFG[type.table]?.[result.result];
    const symbols = faceSymbols(face);
    const title = foundry.utils.escapeHTML(face?.label ? game.i18n.localize(face.label) : "");
    const html = `<span class="ffg-neon-die ${type.kind}${symbols.length > 1 ? " two" : ""}${symbols.length ? "" : " blank"}${symbols.includes("dark") ? " dark" : ""}" data-tooltip="${title}" aria-label="${title}">`
      + `<svg viewBox="0 0 48 48" aria-hidden="true"><polygon points="${type.points}"/><polygon points="${type.points}"/></svg><span class="face">${symbols.map(glyph).join("")}</span></span>`;
    return { kind: type.kind, symbols, html };
  }

  /**
   * What the card's template needs for the neon look.
   * @param {RollFFG} roll
   * @returns {?{line: string, net: string}} null for the pictures
   */
  static context(roll) {
    if (!this.neon || !roll.hasFFG) return null;
    const rolled = roll.dice.flatMap((term) => term.results.filter((result) => !result.discarded).flatMap((result) => this.die(term, result)?.symbols ?? []));
    const line = resultLine(rolled, roll.ffg)
      .map((group) => `<span>${group.map(({ symbol, cancelled }) => `<i class="${symbol}${cancelled ? " cancelled" : ""}">${glyph(symbol)}</i>`).join("")}</span>`)
      .join("");
    const net = Object.keys(CODE)
      .filter((symbol) => n(roll.ffg[symbol]))
      .map((symbol) => {
        const label = CONFIG.FFG.diceresults?.[symbol];
        return `<li class="ffg-neon-net ${symbol}" data-tooltip="${foundry.utils.escapeHTML(label ? game.i18n.localize(label) : symbol)}">${n(roll.ffg[symbol])}${glyph(symbol)}</li>`;
      })
      .join("");
    return { line, net };
  }
}
