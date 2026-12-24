/**
 * Signature abilities that change dice already rolled (Unmatched Calibration, Destiny, Fortune, Tradecraft): choose a
 * card, choose its dice, and the check is posted again with the changed dice, the old card marked as replaced - what
 * Caretaker's reroll does (helpers/caretaker.js), which does the counting here too.
 */
import Caretaker from "./caretaker.js";
import TalentRerolls from "./talent-rerolls.js";
import SpendResults from "./spend-results.js";
import RangeBands from "./range-bands.js";
import { tokenOf } from "./talent-combat.js";
import { BANDS, nat, norm } from "./force-effects.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";
import { escapeHTML } from "./html.js";

const TABLES = {
  AbilityDie: "ABILITY_RESULTS",
  ProficiencyDie: "PROFICIENCY_RESULTS",
  BoostDie: "BOOST_RESULTS",
  ChallengeDie: "CHALLENGE_RESULTS",
  DifficultyDie: "DIFFICULTY_RESULTS",
  SetbackDie: "SETBACK_RESULTS",
  ForceDie: "FORCE_RESULTS",
};
const NAMES = { AbilityDie: "Ability", ProficiencyDie: "Proficiency", BoostDie: "Boost", ChallengeDie: "Challenge", DifficultyDie: "Difficulty", SetbackDie: "Setback", ForceDie: "Force" };
export const POSITIVE = ["AbilityDie", "ProficiencyDie", "BoostDie"];
export const NEGATIVE = ["ChallengeDie", "DifficultyDie", "SetbackDie"];
const CODES = { success: "[SU]", advantage: "[AD]", triumph: "[TR]", light: "[LI]", dark: "[DA]" };
const HOW_MANY = 12;

const t = (key, data) => (data ? game.i18n.format(`SWFFG.Signature.${key}`, data) : game.i18n.localize(`SWFFG.Signature.${key}`));
const dieName = (cls) => game.i18n.localize(`SWFFG.Dice${NAMES[cls]}`);
const faces = (cls) => CONFIG.FFG[TABLES[cls]] ?? {};
/** A face in words; the Force die's have no name of their own. */
function faceLabel(cls, result) {
  const face = faces(cls)[result] ?? {};
  if (face.label) return game.i18n.localize(face.label);
  return ["light", "dark"].filter((side) => nat(face[side])).map((side) => t(`Dice.${side}`, { count: nat(face[side]) })).join(", ");
}

/** The dice of a card of the classes wanted. */
function diceOf(message, classes) {
  const out = [];
  (Caretaker._stored(message)?.data.terms ?? []).forEach((term, index) => {
    if (!classes.includes(term?.class)) return;
    (term.results ?? []).forEach((result, place) => {
      if (result?.active !== false && !result?.discarded && faces(term.class)[result.result]) out.push({ term: index, result: place, cls: term.class, face: result.result });
    });
  });
  return out;
}

/** What a card shows of its check, for a list to choose from. */
function describe(message) {
  const div = document.createElement("div");
  div.innerHTML = message.flavor ?? "";
  const roller = SpendResults.rollerActor(message);
  return `${message.speaker?.alias || roller?.name || ""}: ${div.textContent.replace(/\s+/g, " ").trim().slice(0, 70)}`;
}

/** The latest cards an ability may change, the newest first. */
function cards(ctx, { classes, skills = null, ally = null, filter = null }) {
  const own = tokenOf(ctx.actor);
  const near = (actor) => {
    if (!ally || !own) return false;
    const token = tokenOf(actor);
    return token && token.document.disposition === own.document.disposition && BANDS.indexOf(RangeBands.measure(own, token)?.band) <= BANDS.indexOf(ally);
  };
  const out = [];
  for (const message of [...game.messages.contents].reverse()) {
    if (out.length >= HOW_MANY) break;
    if (message.isContentVisible === false || TalentRerolls._problem(message) || message.id === ctx.message?.id) continue;
    const roller = SpendResults.rollerActor(message);
    if (roller?.uuid !== ctx.actor.uuid && !near(roller)) continue;
    if (skills && !skills.includes(norm(message.flags?.starwarsffg?.check?.skill))) continue;
    if (!diceOf(message, classes).length || (filter && !filter(message))) continue;
    out.push(message);
  }
  return out;
}

async function chooseCard(ctx, list) {
  if (!list.length) return ui.notifications.warn(t("Errors.NoCard")) && null;
  if (list.length === 1) return list[0];
  const id = await DialogV2.prompt({
    window: { title: ctx.power.name },
    classes: ["dialog", "starwarsffg"],
    content: `<p class="notes">${escapeHTML(t("Ask.Card"))}</p><select name="card" style="width:100%;">${list.map((message) => `<option value="${message.id}">${escapeHTML(describe(message))}</option>`).join("")}</select>`,
    ok: { label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), callback: (_event, button) => button.form.elements.card.value },
    rejectClose: false,
  });
  return list.find((message) => message.id === id) ?? null;
}

/**
 * Choose dice, and for each what happens to it.
 * @param {(die: object) => {value: string, label: string}[]} waysOf
 * @returns {Promise<?{term: number, result: number, cls: string, face: number, way: string}[]>}
 */
async function chooseDice(ctx, dice, { max, hint, waysOf }) {
  const rows = dice
    .map((die, index) => {
      const ways = waysOf(die);
      const select = ways.length > 1
        ? `<select name="way-${index}" style="flex:0 1 13em;">${ways.map((way) => `<option value="${way.value}">${escapeHTML(way.label)}</option>`).join("")}</select>`
        : `<input type="hidden" name="way-${index}" value="${ways[0].value}" />`;
      return `<div style="display:flex;align-items:center;gap:6px;margin:2px 0;"><label style="display:flex;flex:1;align-items:center;gap:6px;">
        <input type="checkbox" name="die" value="${index}" ${dice.length <= max ? "checked" : ""} />
        <img src="${escapeHTML(faces(die.cls)[die.face].image)}" alt="" style="width:24px;height:24px;border:none;" />
        <span>${escapeHTML(`${dieName(die.cls)}: ${faceLabel(die.cls, die.face)}`)}</span></label>${select}</div>`;
    })
    .join("");
  const answer = await DialogV2.wait({
    window: { title: ctx.power.name },
    classes: ["dialog", "starwarsffg"],
    position: { width: 440 },
    content: `<p class="notes">${escapeHTML(hint)}</p><div style="max-height:22em;overflow:auto;">${rows}</div>`,
    render: (_event, dialog) => {
      const root = dialog?.element;
      const boxes = [...(root?.querySelectorAll?.("input[name='die']") ?? [])];
      const sync = () => {
        const count = boxes.filter((box) => box.checked).length;
        for (const box of boxes) box.disabled = !box.checked && count >= max;
        const ok = root?.querySelector?.("button[data-action='change']");
        if (ok) ok.disabled = count === 0;
      };
      for (const box of boxes) box.addEventListener("change", sync);
      sync();
    },
    buttons: [
      { action: "change", icon: "fa-solid fa-dice", label: game.i18n.localize("SWFFG.TalentCombat.Confirm"), default: true, callback: (_event, button) => ({ picks: [...button.form.querySelectorAll("input[name='die']:checked")].map((box) => ({ ...dice[Number(box.value)], way: button.form.elements[`way-${box.value}`].value })) }) },
      { action: "cancel", icon: "fas fa-times", label: game.i18n.localize("SWFFG.Cancel") },
    ],
    rejectClose: false,
  });
  const picks = (answer && typeof answer === "object" ? answer.picks : []).slice(0, max);
  return picks.length ? picks : null;
}

/** A die rolled now, as the stored roll keeps it. */
async function roll(cls) {
  const Die = game.ffg.diceterms.find((candidate) => candidate.name === cls);
  const die = new Die({ number: 1 });
  await die.evaluate();
  return die;
}

/** Put a freshly rolled die of another kind into the stored roll. */
async function addDie(data, cls) {
  const die = await roll(cls);
  const own = die.toJSON();
  const term = data.terms.find((candidate) => candidate?.class === cls);
  if (term) {
    term.results.push(own.results[0]);
    term.number = term.results.length;
  } else {
    if (data.terms.length) data.terms.push({ class: "OperatorTerm", options: {}, evaluated: true, operator: "+" });
    data.terms.push(own);
  }
  return own.results[0].result;
}

function addSymbols(data, symbols) {
  data.addedResults = Array.isArray(data.addedResults) ? data.addedResults : [];
  for (const [symbol, value] of Object.entries(symbols)) {
    if (!nat(value) || !CODES[symbol]) continue;
    data.addedResults.push({ type: symbol[0].toUpperCase() + symbol.slice(1), symbol: CODES[symbol], value: nat(value), negative: false, source: "talent", postRoll: true });
  }
}

/** Change one die in the stored roll. @returns {Promise<string>} "Ability: blank → 1 success" */
async function change(data, pick) {
  const term = data.terms[pick.term];
  const old = term.results[pick.result];
  const before = faceLabel(pick.cls, pick.face);
  const said = (after, cls = pick.cls) => t("Dice.Change", { die: dieName(pick.cls), before, after: cls === pick.cls ? after : `${dieName(cls)}, ${after}` });
  if (pick.way === "remove") {
    term.results[pick.result] = null;
    return t("Dice.Removed", { die: dieName(pick.cls), before });
  }
  if (pick.way.startsWith("face:")) {
    const face = Number(pick.way.slice(5));
    term.results[pick.result] = { ...old, result: face, ffg: faces(pick.cls)[face] };
    return said(faceLabel(pick.cls, face));
  }
  if (pick.way === "reroll") {
    const [fresh] = (await roll(pick.cls)).results;
    term.results[pick.result] = { ...old, result: fresh.result, active: true, ffg: fresh.ffg ?? faces(pick.cls)[fresh.result] };
    return said(faceLabel(pick.cls, fresh.result));
  }
  // rerolled as another die
  term.results[pick.result] = null;
  return said(faceLabel(pick.way, await addDie(data, pick.way)), pick.way);
}

/**
 * Change dice on a card the ability may reach.
 * @param {object} ctx
 * @param {object} spec
 * @param {string[]} spec.classes      dice that may be chosen
 * @param {number} spec.max
 * @param {string} spec.hint
 * @param {Function} [spec.waysOf]     what may happen to a die (default: reroll it)
 * @param {Function} [spec.limits]     (picks) => text of a rule the choice breaks, or null
 * @param {Function} [spec.after]      (data, picks, message) => {symbols, dice, lines}: what is added once the dice are changed
 * @param {string[]} [spec.skills] [spec.ally] [spec.filter]  which cards, see cards()
 * @returns {Promise<?{line: string, message: ChatMessage}>}
 */
export async function changeDice(ctx, { classes, max, hint, waysOf = () => [{ value: "reroll", label: "" }], limits = null, after = null, ...where }) {
  const message = await chooseCard(ctx, cards(ctx, { classes, ...where }));
  if (!message) return null;
  const picks = await chooseDice(ctx, diceOf(message, classes), { max, hint, waysOf });
  if (!picks) return null;
  const broken = limits?.(picks);
  if (broken) return ui.notifications.warn(broken) && null;
  // somebody may have rerolled it while the dialog stood open
  if (TalentRerolls._problem(message)) return ui.notifications.warn(t("Errors.NoCard")) && null;
  const data = foundry.utils.deepClone(Caretaker._stored(message).data);
  const lines = [];
  for (const pick of picks) lines.push(await change(data, pick));
  for (const term of data.terms) {
    if (!Array.isArray(term?.results)) continue;
    term.results = term.results.filter(Boolean);
    if (TABLES[term.class]) term.number = term.results.length;
  }
  Caretaker._recount(data);
  const extra = after?.(data, picks, message) ?? {};
  for (const cls of extra.dice ?? []) lines.push(`${dieName(cls)}: ${faceLabel(cls, await addDie(data, cls))}`);
  addSymbols(data, extra.symbols ?? {});
  Caretaker._recount(data);
  lines.push(...(extra.lines ?? []));
  const created = await Caretaker.repost(message, data, plainName(ctx));
  return created ? { line: t("Dice.Done", { check: describe(message), changes: lines.join("; ") }), message: created } : null;
}

/** The ability's name for a card's title, without "(reSpecialized)": the tag it goes in is bracketed itself. */
const plainName = (ctx) => String(ctx.power.name).replace(/\s*\([^)]*\)/g, "").trim();

/** Symbols added to a card once it was rolled (Unmatched Negotiation's triumph on a failure). */
export async function addToCard(ctx, { symbols, ...where }) {
  const message = await chooseCard(ctx, cards(ctx, { classes: [...POSITIVE, ...NEGATIVE], ...where }));
  if (!message) return null;
  const data = foundry.utils.deepClone(Caretaker._stored(message).data);
  addSymbols(data, symbols);
  Caretaker._recount(data);
  const created = await Caretaker.repost(message, data, plainName(ctx));
  return created ? { line: t("Dice.Added", { check: describe(message) }), message: created } : null;
}

/** How many of a card's positive dice show a blank face. */
export function blanks(data) {
  let all = 0;
  let blank = 0;
  for (const term of data.terms) {
    if (!POSITIVE.includes(term?.class)) continue;
    for (const result of term.results ?? []) {
      const face = result && faces(term.class)[result.result];
      if (!face) continue;
      all += 1;
      if (!["success", "advantage", "triumph"].some((symbol) => nat(face[symbol]))) blank += 1;
    }
  }
  return { all, blank };
}

export const facesOf = (cls) => Object.keys(faces(cls)).map((key) => ({ value: `face:${key}`, label: faceLabel(cls, key) }));
