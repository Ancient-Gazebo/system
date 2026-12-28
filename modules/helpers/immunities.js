/**
 * What a creature cannot be harmed by, read from its abilities and species: a droid (an Antique) has no lungs and no blood,
 * and an adversary's "does not breathe" or "immune to poison" says so in its own words.
 */
import TalentAutomation from "./talent-automation.js";
import Medicine from "./medicine.js";

const WORDS = {
  poison: /\bimmun\w*\b[^.;]{0,50}\b(poison|toxin|venom)|\b(unaffected|not affected)\b[^.;]{0,50}\b(poison|toxin|venom)/i,
  breath: /\b(do(es)? not|don'?t|doesn'?t|need not|no need to|never)\b[^.;]{0,50}\bbreathe\b|\b(cannot|can'?t|immune to|unaffected by)\b[^.;]{0,30}\bsuffocat|\bdo(es)? not (need|require) (air|oxygen)/i,
  vacuum: /\b(survive|unaffected|immune|unharmed|function)\b[^.;]{0,60}\bvacuum\b/i,
  water: /\bbreathe\b[^.;]{0,30}\b(under ?water|water)\b|\bunder ?water\b[^.;]{0,40}\bbreathe\b|\bamphibious\b/i,
};

/** Every ability's words: the actor's own ability items and its species'. */
function words(actor) {
  const out = [];
  for (const item of actor?.items ?? []) {
    if (item.type === "ability") out.push(`${item.name}. ${item.system?.description ?? ""}`);
    if (item.type === "species") for (const ability of Object.values(item.system?.abilities ?? {})) out.push(`${ability?.name ?? ""}. ${ability?.system?.description ?? ability?.description ?? ""}`);
  }
  return out.map((text) => text.replace(/<[^>]*>/g, " ")).join("\n");
}

/**
 * @param {?Actor} actor
 * @param {"poison"|"breath"|"vacuum"|"water"} to
 * @returns {boolean}
 */
export default function immune(actor, to) {
  if (!actor) return false;
  const text = words(actor);
  if (WORDS[to].test(text)) return true;
  if (to === "water") return false;
  if (TalentAutomation.isDroid(actor) || Medicine.isDroid?.(actor)) return true;
  // whoever survives in vacuum does without air as well
  return to === "breath" && WORDS.vacuum.test(text);
}
