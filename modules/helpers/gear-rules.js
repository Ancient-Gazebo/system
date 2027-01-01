/**
 * Rules that weapons, armour, gear and their attachments carry only as text (the Talent Automation toggle). Read from the
 * wording of the item's rule lines, never from its name, so copies with a name of their own and attachments put on by hand
 * count as well. Where each kind comes up:
 *
 *   Apply Damage     soak against ion, blasters, slugthrowers, Blast ..., Reactive Plating, damage against droids
 *   Spend Results    "GM may spend [TH][TH] or [DE] to ..." of the weapon, and what the target's armour does to an attacker
 *   First checks     Set Trigger, BMI-Linked Trigger, Removed Safety Features, Signature Scent (ItemRules.firstChecks)
 *   Automatic dice   lines without a condition, and those whose condition can be measured (ItemRules.extras)
 *   Modes            Overcharge Valve, priming all the ammunition, Energy Overclock, Damping Emitter (ItemRules.modesOf)
 *   Talents panel    Tibanna-Jacked, Arquebus, Heartwood, Dual-Phase, a med-aid patch
 *   Character Pilot  "gr-..." entries: powered armour, recharging, self-repair, SmartMed, pain editors ...
 *   Vehicles         countermeasures, targeting and slicing computers (helpers/crew-actions.js asks)
 *
 * What a part already gives through a modifier of its own is never added again: {@link carries} compares the line with the
 * rows of the same item, attachment or modification. Lines with a condition nothing here can judge are left to
 * helpers/text-talents.js, which offers them as tick boxes ({@link GearRules.sources}).
 */
import AttackModifiers from "./attack-modifiers.js";
import TalentAutomation from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import MedicalItems from "./medical-items.js";
import ItemDamage from "./item-damage.js";
import IonRules from "./ion.js";
import { working } from "./item-rules.js";
import { workingAttachments } from "./working-attachments.js";
import { readable } from "./talent-text.js";
import { skillsIn } from "./signature-text.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { STATUS, findStatusEffect, strainTrack } from "./status-effects.js";
import { askChoices, chargeStrain, marker, mayUse, postLines, slug, stampUse, tokenOf } from "./talent-combat.js";
import { forceRating, mark, rollTalentCheck, skillKeysOf } from "./talent-tactics.js";
import { isDroid } from "./talent-upgrades.js";
import Traits from "./traits.js";
import CheckOutcome from "../dice/check-outcome.js";

const POWERED = "talent-gear-powered";
const CLAWS = "talent-gear-claws";
const TRACTOR = "talent-crew-tractor";
const SYM = "\\[(?:BO|SE|SU|FA|AD|TH|TR|DE|LI|DA)\\]";
const FIELD = { BO: "boost", SE: "setback", SU: "success", FA: "failure", AD: "advantage", TH: "threat", TR: "triumph", DE: "despair", LI: "light", DA: "dark" };
const WORDS = { boost: "Boost", setback: "Setback", success: "Success", failure: "Failure", advantage: "Advantage", threat: "Threat", triumph: "Triumph", despair: "Despair", light: "Light", dark: "Dark", upgradeAbility: "Upgrade", remsetback: "Remove Setback" };
const SOCIAL = ["Charm", "Coercion", "Deception", "Leadership", "Negotiation"];
const COMBAT = ["Brawl", "Melee", "Lightsaber", "Ranged (Light)", "Ranged (Heavy)", "Gunnery"];
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, once: 1, twice: 2 };

const normalize = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const nat = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
const num = (word) => NUMBERS[String(word ?? "").toLowerCase()] ?? nat(word);
const t = (key, data) => (data ? game.i18n.format(`SWFFG.GearRules.${key}`, data) : game.i18n.localize(`SWFFG.GearRules.${key}`));
const rowsOf = (part) => Object.values(part?.system?.attributes ?? {}).filter((row) => row?.modtype);
const kindOf = (item) => normalize(item?.system?.skill?.value ?? item?.system?.skill);
const symbolsIn = (text) => {
  const out = {};
  for (const [, code] of String(text).matchAll(/\[([A-Z]{2})\]/g)) if (FIELD[code]) out[FIELD[code]] = (out[FIELD[code]] ?? 0) + 1;
  return out;
};
const qualityRank = (item, name) => {
  // a weapon in hand has its loaded ammo's too (integrations/special-ammo.js)
  item = game.ffg?.SpecialAmmo?.withAmmo(item) ?? item;
  const mods = [...(item?.system?.itemmodifier ?? []).filter((mod) => mod?.system?.active !== false)];
  for (const attachment of workingAttachments(item)) for (const mod of attachment?.system?.itemmodifier ?? []) if (mod?.system?.active) mods.push(mod);
  const same = mods.filter((mod) => normalize(String(mod?.name ?? "").replace(/<[^>]*>|\s*\d+\s*$/g, "").replace(/\bquality\b/i, "")) === normalize(name));
  return same.reduce((sum, mod) => sum + (nat(mod.system?.rank) || 1), 0);
};

/** Rule lines by description: they are asked for again and again while a roll dialog is open. */
const cache = new Map();

/**
 * The rule lines of a description: the importer's lines, what follows a "Base Mods" heading, or failing both every
 * sentence of it (`prose`).
 * @returns {{lines: string[], prose: boolean}}
 */
export function ruleLines(html) {
  const raw = String(html ?? "");
  if (!raw.trim()) return { lines: [], prose: false };
  let found = cache.get(raw);
  if (found) return found;
  // "Accurate Quality - Accurate weapons are ...": what a quality is, which the system knows already
  const defines = /^(?:\d+ )?(?:[A-Z][\w'-]*(?: [A-Z\d][\w'-]*)* Quality|Cumbersome|Inaccurate|Accurate|Unwieldy|Defensive|Deflection) - |^[A-Z][a-z]+ \d+ means\b/;
  const clean = (parts) => parts.map((part) => readable(part)).filter((line) => /[a-z]/i.test(line) && !defines.test(line));
  const divs = [...raw.matchAll(/<div class="ffg-mod-line">([\s\S]*?)<\/div>/gi)].map((match) => match[1]);
  const at = divs.length ? -1 : raw.search(/Base Mods?\b/i);
  if (divs.length) found = { lines: clean(divs), prose: false };
  else if (at >= 0) found = { lines: clean(raw.slice(at).replace(/^Base Mods?:?/i, "").split(/<\/(?:div|p|li|h\d)>|<br\s*\/?>/i)), prose: false };
  else found = { lines: readable(raw).split(/(?<=[.!;])\s+(?=[A-Z[(])/).filter((line) => line && !defines.test(line)), prose: true };
  if (cache.size > 2000) cache.clear();
  cache.set(raw, found);
  return found;
}

/**
 * The parts of an item that hold rules: itself, its working attachments and their active modifications.
 * @returns {{name: string, lines: string[], prose: boolean, source: object, item: object, count: number}[]}
 */
function partsOf(item) {
  if (!item) return [];
  const out = [{ name: item.name ?? "", ...ruleLines(item.system?.description), source: item, item, count: 1, own: true }];
  const mods = (owner, name) => {
    for (const mod of owner?.system?.itemmodifier ?? []) {
      if (!mod?.system?.active) continue;
      const read = ruleLines(mod.system?.description);
      out.push({ name, ...(read.lines.length ? read : { lines: [readable(mod.name)], prose: false }), source: mod, item, count: nat(mod.system?.rank) || 1, mod: true });
    }
  };
  for (const attachment of workingAttachments(item)) {
    out.push({ name: attachment.name ?? "", ...ruleLines(attachment.system?.description), source: attachment, item, count: 1 });
    mods(attachment, attachment.name ?? "");
  }
  // a ship's attachment is an item of its own
  if (item.type === "shipattachment") mods(item, item.name);
  return out;
}

/** Every line of an item that matches, with its match. */
function find(item, pattern) {
  const out = [];
  for (const part of partsOf(item)) {
    for (const line of part.lines) {
      const match = pattern.exec(line);
      if (match) out.push({ ...part, line, match });
    }
  }
  return out;
}

const wornBy = (actor, types = ["armour", "gear"]) => [...(actor?.items ?? [])].filter((item) => types.includes(item.type) && working(item));
/** The same over everything an actor wears. */
const worn = (actor, pattern, types) => wornBy(actor, types).flatMap((item) => find(item, pattern));

/**
 * What somebody's worn things take off a Blast by themselves: `{soak, less, names}`.
 * @param {?Actor} target
 * @param {object} itemData
 * @param {boolean} strain
 */
export function blastDefence(target, itemData, strain) {
  const rows = GearRules.defenceRows(target, itemData, { blast: true, strain }).filter((row) => row.checked && !row.once && !row.half && !row.noSoak && (!row.onlyStrain || strain));
  return { soak: rows.reduce((sum, row) => sum + nat(row.soak), 0), less: rows.reduce((sum, row) => sum + nat(row.less), 0), names: rows.map((row) => row.name) };
}

/** Whether a part's own modifiers already give a die or symbol to a check of this skill. */
function carries(part, field, skillKey) {
  const word = WORDS[field];
  if (!word) return false;
  const says = (text) => String(text ?? "").includes(word) && (field !== "setback" || !/Remove/.test(text));
  return rowsOf(part.source).some((row) => (/^(?:Roll|Result|Dice) Modifiers$/.test(row.modtype) ? says(row.mod) : /^(?:Skill|Characteristic) /.test(row.modtype) && says(row.modtype) && (!row.mod || normalize(row.mod) === normalize(skillKey) || row.modtype.startsWith("Characteristic"))));
}

/** The same for helpers/text-talents.js, which writes a removed setback as "-setback". */
export const partCarries = (source, field, skillKey) => Boolean(source.part) && carries(source.part, field === "-setback" ? "remsetback" : field === "upgrade" ? "upgradeAbility" : field, skillKey);

/** A line that always counts: "Adds [BO] to all Stealth checks", with the skills and dice it names. */
const always = new Map();
export function alwaysOf(line) {
  if (always.has(line)) return always.get(line);
  const out = [];
  // "Add [AD] to Coercion checks and [TH] to Charm checks"
  for (const piece of line.replace(new RegExp(`,? and ((?:${SYM})+) to`, "g"), ". Adds $1 to").split(/\.\s+/)) {
    const part = piece.replace(/\.$/, "").trim();
    let found = new RegExp(`^(?:the )?(?:wearer |wielder |user )?(suffers?|adds?|grants?|gains?|provides?|removes?)(?: an?)?(?: automatic)? ((?:${SYM})+) (?:to|on|from) (?:(?:all|any|the|wearer's|user's|their|his|successful) )*(.+?)(?: skill)? checks?(?: while wearing this armor)?$`, "i").exec(part);
    let dice = null;
    if (found) {
      dice = symbolsIn(found[2]);
      if (/^remove/i.test(found[1])) dice = dice.setback ? { remsetback: dice.setback } : null;
    } else {
      found = /^(?:wearer )?(upgrades?) (?:the )?ability of (?:(?:all|any) )?(.+?) checks?(?: (?:by )?(once|twice|1|2))?(?: while (?:wearing this armor|suit is active))?$/i.exec(part);
      if (found) {
        dice = { upgradeAbility: num(found[3] ?? "once") };
        found = [found[0], found[1], "", found[2]];
      }
    }
    if (!found || !dice) continue;
    const what = found[3].trim();
    const traits = [...what.matchAll(/\b(Brawn|Agility|Intellect|Cunning|Willpower|Presence)-?/g)].map((match) => match[1]);
    if (traits.length && /^(?:(?:Brawn|Agility|Intellect|Cunning|Willpower|Presence)-?(?:,| or| and)* ?)+(?:based)?$/.test(what)) out.push({ dice, traits, skills: [] });
    else if (/^social$/i.test(what)) out.push({ dice, traits: [], skills: SOCIAL });
    else if (/^combat$/i.test(what)) out.push({ dice, traits: [], skills: COMBAT });
    else {
      const names = skillsIn(what);
      const rest = names.reduce((text, name) => text.replaceAll(name, ""), what).replace(/\bskills?\b|\band\b|\bor\b|[,()\s:-]/gi, "").replace(/ranged|heavy|light|space|planetary|computers|hacking|sysops/gi, "");
      if (names.length && !rest) out.push({ dice, traits: [], skills: names });
    }
  }
  always.set(line, out);
  return out;
}

/* -------------------------------------------- */
/*  What the lines say                          */
/* -------------------------------------------- */

/** Lines this file carries out, so the text reader does not offer them a second time. */
const HANDLED = [
  /first combat check/i, /\bfirst (?:Charm|Coercion|Negotiation|Deception|Leadership)\b/, /\bone Ranged combat check per encounter/i,
  /ability on Ranged combat checks made with this weapon/i, /combat checks with this weapon\.?$/i, /\b(?:long or extreme|long and extreme) range/i,
  /at short range once/i, /beyond Short range/i, /engaged with a single opponent/i, /^Upgrade difficulty of combat checks/i,
  /due to the target's cover are removed/i, /use of Guarded Stance/i, /makes a Force check, add/i, /with Ion quality/i,
  /upgrade the difficulty of an attack/i, /suffer up to (?:Force Rating|\d) (?:in )?strain/i, /ignores target's melee defense/i,
  /med-aid patch/i, /\b(?:GM|may) spends? \[/i,
];

/** Soak and damage the wearer's things take off a hit: `[pattern, when, what it does]`. `when(hit)`: true, false or null (ask). */
const DEFENCE = [
  [/Increase soak by (\d+) against weapons with Ion/i, (hit) => hit.ion, (match) => ({ soak: nat(match[1]) })],
  [/\+(\d+) soak vs blaster and flame/i, (hit) => hit.blaster || hit.flame, (match) => ({ soak: nat(match[1]) })],
  [/\+(\d+) soak when wearer suffers damage from a slugthrower/i, (hit) => hit.slug, (match) => ({ soak: nat(match[1]) })],
  [/\+(\d+) soak against damage from the Blast quality/i, (hit) => hit.blast, (match) => ({ soak: nat(match[1]) })],
  [/\+(\d+) soak when hit by Brawl or bludgeoning/i, (hit) => (hit.kind === "brawl" ? true : hit.kind === "melee" ? null : false), (match) => ({ soak: nat(match[1]) })],
  [/soak value of (\d+) against all energy/i, (hit) => hit.blaster || hit.ion, (match, item) => ({ soak: Math.max(0, nat(match[1]) - nat(item.system?.soak?.adjusted ?? item.system?.soak?.value)) })],
  [/soak (\d+) against damage from (?:the )?Blast/i, (hit) => hit.blast, (match, item) => ({ soak: Math.max(0, nat(match[1]) - nat(item.system?.soak?.adjusted ?? item.system?.soak?.value)) })],
  [/count soak as (\w+) higher/i, () => true, (match) => ({ soak: num(match[1]), onlyStrain: true })],
  [/Reduce damage from fires and weapons with the Burn quality by (\d+)/i, (hit) => hit.burn || hit.flame, (match) => ({ less: nat(match[1]) })],
  [/First time wearer is hit each encounter, reduce damage by (\d+)/i, (hit, item) => ItemDamage.step(item) === "None", (match) => ({ less: nat(match[1]), once: true, breaks: 1 })],
];

export default class GearRules {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static handles(key) {
    return String(key ?? "").startsWith("gr-");
  }

  /** The item a roll's weapon copy was made from, else the copy. */
  static live(itemData) {
    const uuid = itemData?.uuid ?? itemData?.flags?.starwarsffg?.uuid ?? itemData?.flags?.starwarsffg?.ffgUuid ?? null;
    const found = uuid ? fromUuidSync(uuid, { strict: false }) : null;
    return found instanceof Item ? found : itemData;
  }

  /* -------------------------------------------- */
  /*  For helpers/text-talents.js                 */
  /* -------------------------------------------- */

  /** The lines only a player can judge, one source per part, of what is worn and of the weapon rolled. */
  static sources(actor, rolled = null) {
    const out = [];
    const items = wornBy(actor);
    const weapon = rolled?.type === "weapon" ? this.live(rolled) : null;
    if (weapon) items.push(weapon);
    for (const item of items) {
      for (const part of partsOf(item)) {
        // a description without rule lines is read whole, as before
        if (part.prose && part.own && item.type === "weapon") continue;
        const lines = part.lines.filter((line) => !/^(?:Others?|Anyone other|Searchers|Opposing characters|Characters making)\b/i.test(line) && !alwaysOf(line).length && !HANDLED.some((pattern) => pattern.test(line)));
        if (lines.length) out.push({ kind: "gear", name: part.mod ? `${part.name}: ${part.source.name}` : part.name, shown: part.name, rank: part.count, text: lines.map((line) => (/[.!;]$/.test(line) ? line : `${line}.`)).join(" "), activation: "", rules: !part.prose, attributes: () => rowsOf(part.source), part, item });
      }
    }
    return out;
  }

  /* -------------------------------------------- */
  /*  The roll dialog: dice                       */
  /* -------------------------------------------- */

  /** ItemRules.firstChecks' entries out of the text of a weapon or of something worn. */
  static firstChecks(item) {
    if (!this.enabled) return [];
    const out = [];
    for (const part of partsOf(item)) {
      part.lines.forEach((line, index) => {
        const combat = /\bfirst combat check\b/i.test(line) && /\bencounter\b/i.test(line);
        const single = /\bto one Ranged combat check per encounter/i.test(line);
        const named = !combat && /\bfirst\b.*\bcheck\b.*\b(?:each|an|every) encounter\b/i.test(line);
        if (!combat && !single && !named) return;
        // the grip has to be in the hands of somebody wired up for it: the table knows
        const said = new RegExp(`(?:${SYM})+`).exec(line)?.[0];
        if (!said) return;
        let pool = Object.fromEntries(Object.entries(symbolsIn(said)).map(([field, count]) => [field, count * part.count]));
        if (/\bremoves?\b/i.test(line) && pool.setback) pool = { remsetback: pool.setback };
        out.push({ id: `gear-${slug(part.source.name)}-${index}`, scope: "encounter", when: named ? "skills" : item.type === "weapon" ? "weapon" : "combat", ...(named ? { skills: skillsIn(line) } : {}), optional: single, pool, label: part.name });
      });
    }
    return out;
  }

  /**
   * The dice the worn gear, the rolled weapon and the target's gear add to a check, as ItemRules.extras' `add(pool, label)`.
   * @param {{actor: Actor, skillKey: string, live: ?Item, target: ?Token, band: ?string, token: ?Token}} check
   */
  static situation({ actor, skillKey, live = null, target = null, band = null, token = null }, add) {
    if (!this.enabled) return;
    const skill = normalize(skillKey ?? kindOf(live));
    const characteristic = actor?.system?.skills?.[skillKey]?.characteristic;
    const ranged = ["rangedlight", "rangedheavy", "gunnery"].includes(skill);
    const combat = ranged || ["brawl", "melee", "lightsaber"].includes(skill);
    const far = band === "long" || band === "extreme";
    const give = (part, dice) => {
      const left = Object.fromEntries(Object.entries(dice).filter(([field]) => !carries(part, field, skillKey)).map(([field, count]) => [field, count * part.count]));
      if (Object.keys(left).length) add(left, part.name);
    };
    for (const item of wornBy(actor)) {
      for (const part of partsOf(item)) {
        for (const line of part.lines) {
          for (const entry of alwaysOf(line)) {
            if (entry.traits.includes(characteristic) || entry.skills.some((name) => skillKeysOf(actor, name).some((key) => normalize(key) === skill))) give(part, entry.dice);
          }
          if (ranged && far && /\[BO\] to all Ranged attacks at long or extreme/i.test(line)) give(part, { boost: 1 });
          if (combat && /^Upgrade difficulty of combat checks (once|twice)/i.test(line)) add({ upgradeDifficulty: /twice/i.test(line) ? 2 : 1 }, part.name);
        }
      }
    }
    if (live?.type === "weapon") {
      for (const part of partsOf(live)) {
        for (const line of part.lines) {
          let found;
          if (ranged && skill !== "gunnery" && /ability on Ranged combat checks made with this weapon once/i.test(line)) give(part, { upgradeAbility: 1 });
          if ((found = new RegExp(`^(?:wielder )?adds?(?: automatic)? ((?:${SYM})+) to combat checks with this weapon`, "i").exec(line))) give(part, symbolsIn(found[1]));
          if (far && /difficulty of (?:Ranged )?combat checks\b.*\bat (?:targets at )?long (?:or|and) extreme|difficulty of combat checks\b.*against targets at long or extreme/i.test(line)) add({ difficulty: -1 }, part.name);
          if (["engaged", "short"].includes(band) && /ability of combat checks\b.*at short range once/i.test(line)) give(part, { upgradeAbility: 1 });
          if (band && !["engaged", "short"].includes(band) && /difficulty of combat checks\b.*beyond Short range by one/i.test(line)) add({ difficulty: 1 }, part.name);
          if (skill === "lightsaber" && token && /automatic \[AD\] to successful Lightsaber combat checks when engaged with a single opponent/i.test(line) && AttackModifiers.engagedEnemies(token).length === 1) give(part, { advantage: 1 });
          if (target?.actor && /due to the target's cover are removed/i.test(line) && findStatusEffect(target.actor, STATUS.cover)) add({ remsetback: 1 }, part.name);
          if (target?.actor && /use of Guarded Stance/i.test(line) && !ranged && findStatusEffect(target.actor, STATUS.guardedStance)) add({ remsetback: 1 }, part.name);
        }
      }
      // more defence against ion weapons, on the target
      if (target?.actor && qualityRank(live, "Ion")) for (const part of worn(target.actor, /ranged and melee defense by (\d+) against weapons with Ion/i)) add({ setback: nat(part.match[1]) }, `${part.name} (${target.name})`);
    }
  }

  /** [DA] on checks with Force dice while a Corrupted crystal's lightsaber is in hand. */
  static forceDark(actor, pool) {
    if (!this.enabled || !nat(pool?.force)) return null;
    return worn(actor, /makes a Force check, add \[DA\]/i, ["weapon"])[0]?.name ?? null;
  }

  /** The rolled weapon's modes out of its text: more damage or qualities for one attack, and what that costs. */
  static modes(item) {
    if (!this.enabled || item?.type !== "weapon") return [];
    const out = [];
    const parts = partsOf(item);
    const incidental = parts.some((part) => part.mod && /as an incidental instead of a maneuver/i.test(part.lines.join(" ")));
    for (const part of parts) {
      const text = part.lines.join(" ");
      let found = /\bdamage of next attack is increased by (\d+)|\+(\d+) damage for next attack/i.exec(text);
      if (found && /runs out of ammo/i.test(text)) out.push({ id: `gear-overcharge-${slug(part.name)}`, label: part.name, damage: nat(found[1] ?? found[2]), qualities: [], dry: true, note: t("Mode.Dry") });
      found = /counts as having the (.+?) qualit/i.exec(text);
      if (found && /expend all of its ammunition/i.test(text)) {
        const qualities = [...found[1].matchAll(/([A-Z][a-z]+) (\d+)/g)].map(([, name, rank]) => ({ name, rank: nat(rank) }));
        if (qualities.length) out.push({ id: `gear-prime-${slug(part.name)}`, label: t("Mode.Prime"), damage: 0, qualities, dry: true, maneuver: true, note: t("Mode.PrimeNote") });
      }
      found = /spend a maneuver to add ([A-Z][a-z]+) \+(\d+) to weapon until end of round/i.exec(text);
      if (found) out.push({ id: `gear-overclock-${slug(part.name)}`, label: part.name, damage: 0, qualities: [{ name: found[1], rank: nat(found[2]) }], maneuver: !incidental, note: incidental ? "" : t("Mode.Maneuver") });
      if (/adjust lightsaber to deal Stun damage/i.test(text)) {
        const more = parts.filter((other) => other.mod && other.name === part.name && /Stun Damage \+1/i.test(other.lines.join(" "))).reduce((sum, other) => sum + other.count, 0);
        out.push({ id: `gear-damping-${slug(part.name)}`, label: part.name, damage: more - 2, crit: 1, qualities: [{ name: "Stun Damage", rank: 0 }], note: t("Mode.Damping") });
      }
    }
    return out;
  }

  /** The mode of an attack just rolled: the maneuver, and the empty weapon. @returns {Promise<string[]>} */
  static async modeUsed(actor, weapon, mode) {
    const lines = [];
    if (mode?.maneuver && game.combat?.started) await applyToTargetActor(actor, { type: "take-maneuvers", count: 1 });
    if (mode?.dry && weapon instanceof Item) {
      const { default: SpecialAmmo } = await import("../integrations/special-ammo.js");
      if (await SpecialAmmo.runDry(weapon)) lines.push(game.i18n.format("SWFFG.Spend.Summary.OutOfAmmo", { weapon: weapon.name }));
    }
    return lines;
  }

  /** Tick boxes of the Talents panel (helpers/talent-options.js). */
  static options({ actor, item, skill, add }) {
    if (!this.enabled) return;
    const kind = normalize(skill);
    if (item?.type === "weapon") {
      const live = this.live(item);
      const tibanna = find(live, /Upgrade the difficulty of an attack one additional time|upgrade the difficulty of an attack with this weapon once/i);
      const most = tibanna.reduce((sum, part) => sum + part.count, 0);
      if (most) add({ key: "gr-tibanna", talent: tibanna[0].name, label: t("Option.tibanna"), kind: "count", max: most, quiet: true, apply: (pool, count) => pool.upgradeDifficulty(count) });
      for (const part of find(live, /may suffer up to (Force Rating|\d+)(?: in)? strain/i)) {
        const max = /Force/i.test(part.match[1]) ? forceRating(actor) : nat(part.match[1]);
        if (!max) continue;
        if (/\[AD\] for each/i.test(part.line)) add({ key: `gr-strain-${slug(part.name)}`, talent: part.name, label: t("Option.heartwood"), kind: "count", max, strainPer: 1, apply: (pool, count) => (pool.advantage = nat(pool.advantage) + count) });
        else if (/Pierce/i.test(part.lines.join(" "))) add({ key: `gr-pierce-${slug(part.name)}`, talent: part.name, label: t("Option.arquebus"), kind: "count", max, strainPer: 1, quality: "Pierce", qualityPer: 1 });
      }
      for (const part of find(live, /ignores target's melee defense/i)) {
        const target = [...(game.user.targets ?? [])][0];
        const defence = nat(target?.actor?.system?.stats?.defence?.melee);
        add({ key: "gr-dualPhase", talent: part.name, label: t("Option.dualPhase"), period: "encounter", apply: (pool) => (pool.setback = Math.max(0, nat(pool.setback) - defence)) });
      }
    }
    if (kind === "medicine") {
      const patch = [...(actor.items ?? [])].find((entry) => entry.type === "gear" && nat(entry.system?.quantity?.value) > 0 && find(entry, /med-aid patch to add automatic \[SU\]\[AD\]/i).length);
      if (patch) add({ key: "gr-medAid", talent: patch.name, label: t("Option.medAid", { count: nat(patch.system.quantity.value) }), itemUuid: patch.uuid, data: { itemUuid: patch.uuid }, quiet: true, apply: (pool) => {
        pool.success = nat(pool.success) + 1;
        pool.advantage = nat(pool.advantage) + 1;
      } });
    }
  }

  /** What Tibanna-Jacked takes off the Critical rating of the attack in the dialog: `{amount, source}`. */
  static critReduction(app) {
    const count = nat(app?._talentChoices?.["gr-tibanna"]?.count ?? app?._talentChoices?.["gr-tibanna"]);
    return count ? { amount: count, source: app._talentOptionList?.find((entry) => entry.key === "gr-tibanna")?.talent ?? "Tibanna-Jacked" } : null;
  }

  /** The ticked options, once rolled. @returns {Promise<string[]>} */
  static async afterOptions(list) {
    for (const entry of list) {
      if (entry.key !== "gr-medAid" || !entry.data?.itemUuid) continue;
      const patch = await fromUuid(entry.data.itemUuid);
      const left = nat(patch?.system?.quantity?.value);
      if (!left) continue;
      if (left === 1) await patch.delete();
      else await patch.update({ "system.quantity.value": left - 1 });
      return [t("Done.medAid", { item: patch.name, count: left - 1 })];
    }
    return [];
  }

  /* -------------------------------------------- */
  /*  Apply Damage                                */
  /* -------------------------------------------- */

  /** What a hit is made of, as far as the weapon tells: blaster, slugthrower, flame, ion, Burn. */
  static hitOf(itemData, { blast = false, strain = false } = {}) {
    const words = `${itemData?.name ?? ""} ${(itemData?.system?.metadata?.tags ?? []).join(" ")} ${itemData?.system?.special?.value ?? ""}`.toLowerCase();
    const burn = qualityRank(itemData, "Burn") > 0;
    return {
      kind: kindOf(itemData),
      ion: qualityRank(itemData, "Ion") > 0,
      burn,
      blaster: /blaster|laser|bowcaster|energy weapon|disruptor|\bion\b/.test(words),
      slug: /slug|shatter|revolver|arquebus|musket|bow\b|arrow|dart|railgun/.test(words),
      flame: burn && /flame|fire|incendiary|incinerat|inferno/.test(words),
      blast,
      strain,
    };
  }

  /**
   * What the target's armour and gear do against a hit: rows for Apply Damage (ticked when the weapon makes it certain) and
   * for a Blast ({@link blastRows}).
   */
  static defenceRows(target, itemData, context = {}) {
    if (!this.enabled || !target) return [];
    const hit = this.hitOf(itemData, context);
    const out = [];
    if (target.type === "vehicle") {
      if (hit.ion && this.vehicle(target, /Half damage from weapons with Ion/i).length) out.push({ key: "half", name: this.vehicle(target, /Half damage from weapons with Ion/i)[0].name, half: true, checked: true, label: t("Damage.half") });
      return out;
    }
    for (const item of wornBy(target)) {
      for (const [pattern, when, what] of DEFENCE) {
        for (const part of find(item, pattern)) {
          const sure = when(hit, item);
          if (sure === false && !/slug|blaster|energy/i.test(part.line)) continue;
          const effect = what(part.match, item);
          if (!effect.soak && !effect.less) continue;
          // a weapon whose kind nothing tells is asked about, one known to be of another kind is not
          if (!sure && (hit.kind === "brawl" || hit.kind === "melee" || hit.kind === "lightsaber") && /slug|blaster|energy/i.test(part.line)) continue;
          if (sure === false && ((hit.slug && /blaster|energy/i.test(part.line)) || (hit.blaster && /slug/i.test(part.line)))) continue;
          out.push({ key: `${slug(part.name)}-${out.length}`, name: part.name, ...effect, checked: sure === true, itemUuid: item.uuid, label: t(effect.soak ? "Damage.soak" : effect.once ? "Damage.once" : "Damage.less", { count: effect.soak ?? effect.less, when: part.line }) });
        }
      }
    }
    // swarms, ghosts, Resists Stun (helpers/traits.js)
    out.push(...Traits.defenceRows(target, itemData, hit));
    return out;
  }

  static _rowWords(row) {
    return t(row.noSoak ? "Damage.noSoakShort" : row.half ? "Damage.halfShort" : row.soak ? "Damage.soakShort" : "Damage.lessShort", { count: row.soak ?? row.less ?? 0 });
  }

  static damageHTML(rows) {
    if (!rows.length) return "";
    const esc = foundry.utils.escapeHTML;
    return `<fieldset style="margin-top:6px;"><legend>${esc(t("Damage.Legend"))}</legend>${rows
      .map((row) => `<label style="display:flex;gap:0.4em;align-items:center;" data-tooltip="${esc(row.label)}"><input type="checkbox" name="gearRule" value="${row.key}" ${row.checked ? "checked" : ""} /> <strong>${esc(row.name)}</strong> ${esc(this._rowWords(row))}${row.once ? ` ${esc(t("Damage.onceShort"))}` : ""}</label>`)
      .join("")}</fieldset>`;
  }

  /**
   * The ticked rows, put together.
   * @param {boolean} strain  whether the damage goes to the strain track (Energy Dispersion counts only there)
   */
  static readDamage(root, rows, strain) {
    const ticked = [...(root?.querySelectorAll?.("input[name=gearRule]:checked") ?? [])].map((input) => input.value);
    const chosen = rows.filter((row) => ticked.includes(row.key) && (!row.onlyStrain || strain));
    return {
      chosen,
      soak: chosen.reduce((sum, row) => sum + nat(row.soak), 0),
      less: chosen.reduce((sum, row) => sum + (row.once ? 0 : nat(row.less)), 0),
      // off one hit only
      once: chosen.reduce((sum, row) => sum + (row.once ? nat(row.less) : 0), 0),
      half: chosen.some((row) => row.half),
      noSoak: chosen.some((row) => row.noSoak),
    };
  }

  /** Reactive Plating is spent. @returns {Promise<string[]>} */
  static async defenceUsed(chosen) {
    const lines = [];
    for (const row of chosen) {
      lines.push(t("Done.defence", { name: row.name, what: this._rowWords(row) }));
      if (!row.breaks) continue;
      const item = await fromUuid(row.itemUuid);
      if (item) lines.push(...((await ItemDamage.damage(item, row.breaks, { card: false }))?.lines ?? []));
    }
    return lines;
  }

  /** Damage a weapon deals more (or less) to this target: droids, vehicles, everybody else. @returns {{damage: number, name: string}[]} */
  static damageAgainst(itemData, target) {
    if (!this.enabled || !target || itemData?.type !== "weapon") return [];
    const droid = target.type !== "vehicle" && isDroid(target);
    const out = [];
    for (const part of partsOf(this.live(itemData))) {
      for (const line of part.lines) {
        let found = /damage by \+?(\d+) vs droids|^Damage \+(\d+) vs droids/i.exec(line);
        if (found && (droid || (target.type === "vehicle" && /vehicles/i.test(line)))) out.push({ damage: nat(found[1] ?? found[2]) * part.count, name: part.name });
        found = /Damage -(\d+) vs organic/i.exec(line);
        if (found && !droid && target.type !== "vehicle") out.push({ damage: -nat(found[1]), name: part.name });
      }
    }
    return out;
  }

  /** The same for its Critical rating: `-1` against droids. */
  static critAgainst(itemData, target) {
    if (!this.enabled || !target || target.type === "vehicle" || itemData?.type !== "weapon" || !isDroid(target)) return 0;
    return -find(this.live(itemData), /critical rating by (\d+) vs droids/i).reduce((sum, part) => sum + nat(part.match[1]) * part.count, 0);
  }

  /** Once damage is applied: what the hit does to its wielder, and a tractor beam's hold. @returns {Promise<string[]>} */
  static async afterDamage({ attacker, target, itemData }) {
    if (!this.enabled || !["weapon", "shipweapon"].includes(itemData?.type)) return [];
    const lines = [];
    const beam = qualityRank(itemData, "Tractor");
    if (beam) {
      await mark(target, target.type === "vehicle"
        ? { key: TRACTOR, name: t("Marker.tractor", { count: beam }), img: "icons/svg/net.svg", flags: { tractor: beam }, life: { encounter: true } }
        : { statusId: STATUS.immobilized, flags: { tractor: beam }, life: { encounter: true } });
      lines.push(t(target.type === "vehicle" ? "Done.tractor" : "Done.tractorPerson", { name: target.name, count: beam }));
    }
    const live = this.live(itemData);
    if (attacker && live?.type === "weapon") {
      for (const part of find(live, /Every successful hit inflicts (\d+) strain on wielder/i)) {
        const track = strainTrack(attacker, true);
        if (track) await applyToTargetActor(attacker, { type: "damage", path: `system.stats.${track}.value`, delta: nat(part.match[1]), floor: true });
        lines.push(t("Done.wielderStrain", { name: attacker.name, item: part.name, count: nat(part.match[1]) }));
      }
    }
    return lines;
  }

  /** The tractor beam holding a vehicle: its rating, 0 when free. */
  static tractored(vehicle) {
    return nat(marker(vehicle, TRACTOR)?.flags?.starwarsffg?.tractor);
  }

  static async breakFree(vehicle) {
    await applyToTargetActor(vehicle, { type: "remove-marker", key: TRACTOR });
  }

  /* -------------------------------------------- */
  /*  Spend Results                               */
  /* -------------------------------------------- */

  /** What a quality or table spend costs more or less: Energy Slingshot, an Insulated Firing Mechanism, "Hotspot" armour. */
  static costDelta(item, target, key) {
    if (!this.enabled) return 0;
    let delta = 0;
    const live = this.live(item);
    if (key === "disorient" && find(live, /Triggering the Disorient quality requires \[AD\] instead/i).length) delta -= 1;
    if (key === "weaponDamaged" && this._insulated(live)) delta += 1;
    if (key === "burn" && worn(target, /one additional \[AD\] to activate Burn/i).length) delta += 1;
    if (key === "sunder" && [...(target?.items ?? [])].some((entry) => entry.type === "weapon" && working(entry) && this._insulated(entry))) delta += 1;
    return delta;
  }

  static _insulated(weapon) {
    return find(weapon, /cost of any effect that damages the weapon/i).length > 0;
  }

  /** Whether the target shrugs a quality off, and rounds off how long it lasts: `{immune, less}`. */
  static resists(target, key) {
    if (!this.enabled || !target) return { immune: null, less: 0 };
    const immune = ["burn", "disorient"].includes(key) ? worn(target, /does not suffer effects of Burn or Disorient/i)[0]?.name ?? Traits.immuneTo(target, key) : null;
    let less = 0;
    if (["disorient", "concussive"].includes(key)) less += worn(target, /Reduce (?:the )?duration of disoriented or staggered/i).length ? 1 : 0;
    if (key === "burn") less += worn(target, /activate Burn quality and treat rating as one less/i).length ? 1 : 0;
    return { immune, less };
  }

  /** The runs of symbols a line names as its price: `{costs, rest}`, or null. */
  static _price(line) {
    const found = new RegExp(`((?:\\[(?:TH|DE|AD|TR)\\])+)(?:,? (?:or|as well as)(?: an?)? ((?:\\[(?:TH|DE|AD|TR)\\])+))?`).exec(line);
    if (!found) return null;
    const costs = {};
    for (const run of [found[1], found[2]].filter(Boolean)) {
      const [[field, count] = []] = Object.entries(symbolsIn(run));
      if (field) costs[field] = count;
    }
    return { costs, before: line.slice(0, found.index), rest: line.slice(found.index + found[0].length) };
  }

  /** What a spend does to the weapon and its wielder, for ItemRules.automate. */
  static _effect(text) {
    const out = {};
    let found;
    if ((found = /(?:suffers|inflicts|deals) (\d+) strain/i.exec(text))) Object.assign(out, { type: "ir-strainSelf", amount: nat(found[1]) });
    if ((found = /deals (\d+) wounds to the (?:wielder|wearer)/i.exec(text))) Object.assign(out, { type: "ir-woundsSelf", amount: nat(found[1]) });
    if (/Critical Injury (?:on wielder|with -(\d+))|suffer a Critical injury/i.test(text)) Object.assign(out, { crit: true, self: true, critBonus: -nat(/with -(\d+)/i.exec(text)?.[1]) });
    if (/major damage/i.test(text)) out.itemSteps = 3;
    else if (/damages? (?:the |this )?(?:weapon|panic pistol)|damaged one step|damaging it by one step|weapon becomes damaged/i.test(text)) out.itemSteps = 1;
    if (/out of ammo|out of ammunition|cartridges run out/i.test(text)) out.dry = true;
    else if (/out of power|power pack to run out|cease functioning|stop functioning|sputter and fail|blade to collapse|overheat and (?:jam|inoperable)|cause it to jam/i.test(text)) out.down = true;
    if (/destroying (?:the )?(?:weapon|blaster)|crystal to shatter/i.test(text)) out.itemSteps = 3;
    if (/(?:base|full) damage\)? (?:to|on) (?:the )?(?:wielder|shooter|user)/i.test(text)) out.ownDamage = true;
    return out;
  }

  /**
   * Spends the attack's weapon, the roller's worn armour and the target's armour allow, read from their text.
   * @returns {object[]} options in the shape of ItemRules.spendOptions
   */
  static spendOptions(message, { roller = null, attack = null } = {}) {
    if (!this.enabled) return [];
    const out = [];
    const push = (host, part, index, costs, automation, name) => out.push({
      id: `gr-${host.id ?? "x"}-${slug(part.source.name ?? "")}-${index}`,
      group: "item",
      title: `${name} (${part.name})`,
      description: part.line,
      costs,
      target: null,
      limit: null,
      automation: { type: "gr-spend", ...automation, hostUuid: host.uuid ?? null, part: part.name },
    });
    const own = (host, parts) => {
      for (const part of parts) {
        // crafted items bring theirs as rules (helpers/item-rules.js)
        if (part.own && (host.flags?.starwarsffg?.threatOptions ?? []).length) continue;
        const said = new Set();
        part.lines.forEach((line, index) => {
          if (!/\bspend(?:ing|s)?\b|may cause|out of ammo|damages weapon|causes (?:weapon|blade)/i.test(line) || /cannot be made|requires an additional|additional \[|\bignore\b|\benemy\b|\bsuffers? (?:a )?hit\b|suffering hit|against armor|hostile|attacked by|inflict Critical Injury|\bcheck to\b|\battacker to\b|\bstagger attacker\b|\bimmobilize attacker\b|no need to spend|standard spending|^If this weapon runs out|check against the character/i.test(line)) return;
          const price = this._price(line);
          if (!price || (!price.costs.threat && !price.costs.despair && !/\bspend/i.test(line))) return;
          // the sentence of the price is the rule's, the ones after it finish it
          let effect = this._effect(`${price.before} ${price.rest}`);
          // "... to cause the weapon to overheat. The weapon is damaged one step ..."
          if (part.prose && !Object.keys(effect).length && !/\[/.test(part.lines[index + 1] ?? "")) effect = this._effect(part.lines[index + 1] ?? "");
          const negative = Boolean(price.costs.threat || price.costs.despair);
          if (negative && effect.itemSteps && this._insulated(host) && price.costs.threat) price.costs.threat += 1;
          const extra = negative ? parts.filter((other) => (effect.dry && /out of ammo, it requires an additional \[TH\]/i.test(other.lines.join(" "))) || (effect.itemSteps && other.mod && /required to backfire by 1/i.test(other.lines.join(" ")))).length : 0;
          if (price.costs.threat) price.costs.threat += extra;
          const known = Object.keys(effect).length > 0;
          // the same rule said twice in one description
          const same = JSON.stringify([price.costs, effect]);
          if (known && said.has(same)) return;
          said.add(same);
          const name = effect.dry ? t("Spend.dry") : effect.down ? t("Spend.down") : effect.itemSteps ? t("Spend.damage") : effect.type || effect.crit ? t("Spend.wielder") : t("Spend.other");
          push(host, { ...part, line }, index, price.costs, known ? effect : { note: true }, name);
        });
      }
    };
    const weapon = attack ? this.live(attack.item) : null;
    if (weapon) own(weapon, partsOf(weapon));
    for (const item of wornBy(roller, ["armour"])) own(item, partsOf(item));

    // the target's armour (and guard) against an attacker
    const melee = ["melee", "brawl", "lightsaber"].includes(kindOf(attack?.item));
    const targets = attack ? message.flags?.starwarsffg?.attack?.targets ?? [] : [];
    for (const uuid of targets) {
      const target = fromUuidSync(uuid, { strict: false })?.actor;
      if (!target) continue;
      for (const item of wornBy(target, ["armour", "weapon"])) {
        const parts = partsOf(item);
        for (const part of parts) {
          part.lines.forEach((line, index) => {
            // Stun Matrix: the second and third spends of the line before
            const first = part.lines.slice(0, index + 1).some((entry) => /suffer(?:s|ing) (?:a )?hit from Melee/i.test(entry));
            const answers = (first && /\battacker\b/i.test(line) && melee) || /attack against armor generates/i.test(line) || (/on enemy Melee or Lightsaber check/i.test(line) && ["melee", "lightsaber"].includes(kindOf(attack.item))) || (/When attacked by a lightsaber/i.test(line) && kindOf(attack.item) === "lightsaber") || (/from (?:a )?(?:hostile )?Combat check(?: against the character)?/i.test(line) && /run out of power/i.test(line) && marker(target, POWERED));
            if (!answers) return;
            const price = this._price(line);
            if (!price) return;
            const foe = { actorUuid: roller?.uuid ?? null, foe: true };
            let found;
            let name = "Spend.other";
            if ((found = /suffer (\d+) strain, ignoring soak/i.exec(line))) { foe.strain = nat(found[1]); name = "Spend.foeStrain"; }
            else if ((found = /(?:one hit for|hit for) (\d+) damage/i.exec(line))) {
              foe.damage = nat(found[1]) + parts.filter((other) => other.mod && other.name === part.name && /Increase damage to attacker by \+?1/i.test(other.lines.join(" "))).reduce((sum, other) => sum + other.count, 0);
              name = "Spend.foeDamage";
            } else if ((found = /disorient(?:ed)?(?: attacker)? for (\d+) round/i.exec(line))) { Object.assign(foe, { status: "disoriented", rounds: nat(found[1]) }); name = "Spend.foeDisorient"; }
            else if ((found = /immobilize attacker for (\d+) round/i.exec(line))) { Object.assign(foe, { status: "immobilized", rounds: nat(found[1]) }); name = "Spend.foeImmobilize"; }
            else if ((found = /stagger attacker for (\d+) round/i.exec(line))) { Object.assign(foe, { status: "staggered", rounds: nat(found[1]) }); name = "Spend.foeStagger"; }
            else if (/disarm/i.test(line)) { foe.disarm = weapon instanceof Item ? weapon.id : null; name = "Spend.foeDisarm"; }
            else if (/short out/i.test(line)) { foe.short = weapon instanceof Item ? weapon.uuid : null; name = "Spend.foeShort"; }
            else if (/run out of power/i.test(line)) { foe.power = target.uuid; name = "Spend.power"; }
            push(item, { ...part, line }, index, price.costs, foe, t(name, { count: foe.strain ?? foe.damage ?? foe.rounds ?? 0 }));
          });
        }
      }
    }
    // Refined Cortosis Gauntlets: the target's lightsaber, when it holds one
    return out;
  }

  /** Carry out one of {@link spendOptions}. */
  static async automate(message, automation, target, roller, rollerToken) {
    const host = automation.hostUuid ? await fromUuid(automation.hostUuid) : null;
    const lines = [];
    if (automation.foe) {
      const foe = automation.actorUuid ? await fromUuid(automation.actorUuid) : roller;
      if (!foe) throw new Error(game.i18n.localize("SWFFG.Spend.Errors.NoRoller"));
      const name = rollerToken?.name ?? foe.name;
      if (automation.strain) {
        const track = strainTrack(foe, true);
        if (track) await applyToTargetActor(foe, { type: "damage", path: `system.stats.${track}.value`, delta: automation.strain, floor: true });
        lines.push(t("Done.foeStrain", { name, count: automation.strain }));
      }
      if (automation.damage) {
        const dealt = Math.max(0, automation.damage - nat(foe.system?.stats?.soak?.value));
        if (dealt) await applyToTargetActor(foe, { type: "damage", path: "system.stats.wounds.value", delta: dealt, floor: true });
        lines.push(t("Done.foeDamage", { name, count: dealt, damage: automation.damage }));
      }
      if (automation.status) {
        const status = automation.status === "staggered" ? { key: "staggered", name: game.i18n.localize("SWFFG.Status.Staggered"), img: "icons/svg/daze.svg" } : { statusId: STATUS[automation.status] };
        await applyToTargetActor(foe, { type: "status", status: { ...status, rounds: automation.rounds } });
        lines.push(t(`Done.${automation.status}`, { name, count: automation.rounds }));
      }
      if (automation.disarm) {
        await applyToTargetActor(foe, { type: "drop-weapon", itemId: automation.disarm });
        lines.push(t("Done.disarmed", { name }));
      }
      if (automation.short) {
        const saber = await fromUuid(automation.short);
        if (saber) await IonRules.setDisabled(foe, saber, true);
        lines.push(t("Done.short", { item: saber?.name ?? "" }));
      }
      if (automation.power) {
        const wearer = await fromUuid(automation.power);
        await this._powerDown(wearer, true);
        lines.push(t("Done.powerLost", { name: wearer?.name ?? "" }));
      }
      return { summary: lines.join(" ") || null };
    }
    const holder = host?.parent instanceof Actor ? host.parent : roller;
    if (automation.dry && host instanceof Item) {
      const { default: SpecialAmmo } = await import("../integrations/special-ammo.js");
      if (await SpecialAmmo.runDry(host, message?.rolls?.[0]?.specialAmmo?.ammoId ?? null)) lines.push(game.i18n.format("SWFFG.Spend.Summary.OutOfAmmo", { weapon: host.name }));
    }
    if (automation.down && host instanceof Item && holder) {
      await IonRules.setDisabled(holder, host, true);
      lines.push(t("Done.down", { item: host.name }));
    }
    if (automation.ownDamage && holder) {
      const amount = nat(message?.rolls?.[0]?.data?.system?.damage?.adjusted ?? message?.rolls?.[0]?.data?.system?.damage?.value);
      const dealt = Math.max(0, amount - nat(holder.system?.stats?.soak?.value));
      if (dealt) await applyToTargetActor(holder, { type: "damage", path: "system.stats.wounds.value", delta: dealt, floor: true });
      lines.push(t("Done.foeDamage", { name: holder.name, count: dealt, damage: amount }));
    }
    // strain, wounds, Critical Injuries and damage to the item are ItemRules' own
    const { default: ItemRules } = await import("./item-rules.js");
    const rest = await ItemRules.automate(message, { ...automation, type: automation.amount ? automation.type : "ir-note" }, target, roller, rollerToken);
    if (rest?.summary) lines.push(rest.summary);
    return { summary: lines.join(" ") || null };
  }

  /* -------------------------------------------- */
  /*  Character Pilot                             */
  /* -------------------------------------------- */

  static _crits(actor, severities) {
    return [...(actor?.items ?? [])].filter((item) => item.type === "criticalinjury" && !item.flags?.starwarsffg?.critSuppressed && severities.includes(nat(item.system?.severity)));
  }

  /** What the actor can use, by entry: `{name, item, line}`. */
  static _active(actor) {
    const first = (pattern, types) => worn(actor, pattern, types)[0] ?? null;
    const carried = (pattern) => [...(actor.items ?? [])].filter((item) => item.type === "gear" && nat(item.system?.quantity?.value) > 0).flatMap((item) => find(item, pattern))[0] ?? null;
    return {
      power: first(/power(?:ed)? up/i, ["armour"]),
      recharge: first(/recharge energy weapon that has run out/i) ?? carried(/recharge a depleted piece of equipment|recharge an item or energy weapon/i),
      selfRepair: first(/attempt to repair itself/i, ["armour"]),
      stimpack: first(/may apply stimpack as incidental/i),
      surge: first(/reactivate any overloaded cybernetic implants/i, ["gear"]),
      ignoreCrit: first(/ignore effects of an Easy (?:\([^)]*\) )?Critical Injury/i, ["weapon"]),
      painEditor: first(/activate the pain editor/i, ["gear"]),
      claws: first(/may suffer 1 strain to have their unarmed Brawl attacks deal \+1 damage/i, ["gear"]),
      arm: first(/spend 1 strain to gain an additional free maneuver/i, ["armour"]),
      unstable: first(/spend maneuver to increase Force rating by 1/i, ["weapon"]),
    };
  }

  static pilotEntries(actor) {
    if (!this.enabled || !actor || !["character", "nemesis", "rival"].includes(actor.type)) return [];
    const found = this._active(actor);
    const out = [];
    const used = (part, kind) => TalentUses.enabled && TalentUses.used(actor, slug(part.name), kind);
    const entry = (key, icon, extra = {}) => found[key] && out.push({ key: `gr-${key}`, talent: found[key].name, label: found[key].name, icon, tooltip: t(`Pilot.${key}`), ...extra });
    entry("power", "fa-solid fa-bolt", { maneuver: true, active: !!marker(actor, POWERED) });
    entry("recharge", "fa-solid fa-battery-full", /as an action/i.test(found.recharge?.line ?? "") ? { action: true } : { maneuver: true });
    entry("selfRepair", "fa-solid fa-screwdriver-wrench", found.selfRepair ? { maneuver: true, used: used(found.selfRepair, "encounter") } : {});
    entry("stimpack", "fa-solid fa-syringe", found.stimpack ? { used: used(found.stimpack, "session") } : {});
    entry("surge", "fa-solid fa-plug-circle-bolt", found.surge ? { action: true, used: used(found.surge, "encounter") } : {});
    if (this._crits(actor, [1]).length) entry("ignoreCrit", "fa-solid fa-gem", found.ignoreCrit ? { used: used(found.ignoreCrit, "encounter") } : {});
    if (this._crits(actor, [1, 2, 3, 4]).length) entry("painEditor", "fa-solid fa-brain", found.painEditor ? { used: used(found.painEditor, "encounter") } : {});
    entry("claws", "fa-solid fa-paw", { active: !!marker(actor, CLAWS) });
    entry("arm", "fa-solid fa-hand", {});
    entry("unstable", "fa-solid fa-gem", { maneuver: true, active: !!marker(actor, "talent-gear-unstable") });
    return out;
  }

  static async _powerDown(actor, lost = false) {
    if (!actor) return;
    await applyToTargetActor(actor, { type: "remove-marker", key: POWERED });
    // "cannot be powered up again until end of encounter"
    if (lost) await mark(actor, { key: `${POWERED}-lost`, name: t("Marker.powerLost"), img: "icons/svg/bones.svg", life: { encounter: true } });
  }

  static async run(actor, fullKey, pilot = {}) {
    const key = String(fullKey).replace(/^gr-/, "");
    const part = this._active(actor)[key];
    if (!part) return;
    const maneuver = pilot.spendManeuver ?? (async () => true);
    const action = pilot.spendAction ?? (async () => true);
    const name = tokenOf(actor)?.name ?? actor.name;
    const say = (line, icon = "fa-solid fa-gear") => postLines([line].flat().filter(Boolean), { speaker: ChatMessage.getSpeaker({ actor }), icon });
    switch (key) {
      case "power": {
        if (marker(actor, POWERED)) {
          if (!/up\/down/i.test(part.line) || (await maneuver())) await this._powerDown(actor);
          return;
        }
        if (marker(actor, `${POWERED}-lost`)) return ui.notifications.warn(t("Errors.PowerLost", { item: part.name }));
        if (!(await maneuver())) return;
        const defence = nat(/\+(\d+) defen[sc]es?/i.exec(part.line)?.[1]);
        const soak = nat(/\+(\d+) soak/i.exec(part.line)?.[1]);
        const change = (path, value) => ({ key: path, type: AE_TYPES.ADD, value: String(value) });
        await mark(actor, { key: POWERED, name: t("Marker.power", { item: part.name }), img: "icons/svg/lightning.svg", changes: [...(defence ? [change("system.stats.defence.melee", defence), change("system.stats.defence.ranged", defence)] : []), ...(soak ? [change("system.stats.soak.value", soak)] : [])], life: { encounter: true } });
        return say(t(/lose free maneuver/i.test(part.line) ? "Done.powerSlow" : "Done.power", { name, item: part.name, defence, soak }), "fa-solid fa-bolt");
      }
      case "recharge": {
        const { default: SpecialAmmo } = await import("../integrations/special-ammo.js");
        const empty = SpecialAmmo.reloadable([actor]).filter((item) => item !== part.item);
        if (!empty.length) return ui.notifications.info(t("Errors.NothingEmpty", { name }));
        const picked = empty.length === 1 ? empty[0] : actor.items.get((await askChoices({ title: part.name, hint: t("Ask.recharge"), choices: empty.map((item) => ({ value: item.id, label: SpecialAmmo.nameWithRounds(item) })), one: true }))?.values[0]);
        // paid for once the weapon is sure to be reloaded; spending the action answers nothing
        const pay = /as an action/i.test(part.line) ? async () => (await action(), true) : maneuver;
        if (!picked || !(await SpecialAmmo.reload(picked, { pay, announce: false }))) return;
        return say(t("Done.recharge", { name, item: part.name, weapon: picked.name }), "fa-solid fa-battery-full");
      }
      case "selfRepair": {
        const info = ItemDamage.repairInfo(part.item);
        if (!info) return ui.notifications.info(t("Errors.NotDamaged", { item: part.item.name }));
        if (!(await mayUse(actor, part.name, "encounter")) || !(await maneuver())) return;
        await stampUse(actor, part.name, "encounter");
        // Intellect 2, Mechanics 2
        const { DicePoolFFG } = await import("../dice/pool.js");
        const { RollFFG } = await import("../dice/roll.js");
        const pool = new DicePoolFFG({ proficiency: 2, difficulty: info.difficulty });
        const roll = await new RollFFG(pool.renderDiceExpression(), {}, pool).evaluate();
        const message = await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `${part.name}: ${part.item.name}` });
        return CheckOutcome.settle(message, "selfRepair", { actorUuid: actor.uuid, itemUuid: part.item.uuid });
      }
      case "stimpack":
        if (!(await mayUse(actor, part.name, "session"))) return;
        if (await MedicalItems.apply(actor, "stim", actor)) await stampUse(actor, part.name, "session");
        return;
      case "surge": {
        const down = [...actor.items].filter((item) => item.flags?.starwarsffg?.ionDisabled && item.flags?.starwarsffg?.config?.countsAsCybernetic);
        if (!down.length) return ui.notifications.info(t("Errors.NothingDown", { name }));
        if (!(await mayUse(actor, part.name, "encounter"))) return;
        return rollTalentCheck(actor, { key: "gr-surge", talent: part.name, skills: ["Discipline"], difficulty: 2, period: "encounter", pilot, outcome: { type: "surge", data: { actorUuid: actor.uuid, title: part.name, itemIds: down.map((item) => item.id) } } });
      }
      case "ignoreCrit":
      case "painEditor": {
        const crits = this._crits(actor, key === "ignoreCrit" ? [1] : [1, 2, 3, 4]);
        if (!crits.length || !(await mayUse(actor, part.name, "encounter"))) return;
        const picked = crits.length === 1 ? crits[0] : actor.items.get((await askChoices({ title: part.name, hint: t("Ask.crit"), choices: crits.map((item) => ({ value: item.id, label: item.name })), one: true }))?.values[0]);
        if (!picked) return;
        const { toggleSuppressed } = await import("./crit-automation.js");
        await toggleSuppressed(picked);
        await stampUse(actor, part.name, "encounter");
        return say(t("Done.ignoreCrit", { name, item: part.name, crit: picked.name }), "fa-solid fa-brain");
      }
      case "claws":
        if (marker(actor, CLAWS)) return applyToTargetActor(actor, { type: "remove-marker", key: CLAWS });
        if (!(await chargeStrain(actor, 1))) return;
        await mark(actor, { key: CLAWS, name: t("Marker.claws"), img: "icons/svg/pawprint.svg", life: { encounter: true } });
        return say(t("Done.claws", { name }), "fa-solid fa-paw");
      case "arm":
        if (!(await chargeStrain(actor, 1))) return;
        await applyToTargetActor(actor, { type: "grant-maneuver", withinLimit: true });
        return say(t("Done.arm", { name, item: part.name }), "fa-solid fa-hand");
      case "unstable":
        if (marker(actor, "talent-gear-unstable")) return applyToTargetActor(actor, { type: "remove-marker", key: "talent-gear-unstable" });
        if (!(await maneuver())) return;
        await mark(actor, { key: "talent-gear-unstable", name: t("Marker.unstable"), img: "icons/svg/aura.svg", changes: [{ key: "system.stats.forcePool.max", type: AE_TYPES.ADD, value: "1" }], life: { encounter: true } });
        return say(t("Done.unstable", { name, item: part.name }), "fa-solid fa-gem");
    }
  }

  /** Cat claws: a mode (as {@link modes}) for a bare-handed attack, else null. */
  static claws(actor, item) {
    if (!this.enabled || !marker(actor, CLAWS) || kindOf(item) !== "brawl" || !/unarmed|fist|claw|punch|bare hand/i.test(item?.name ?? "")) return null;
    const crit = nat(item.system?.crit?.adjusted || item.system?.crit?.value);
    return { damage: 1, crit: crit > 3 ? 3 - crit : 0, label: t("Marker.claws") };
  }

  /* -------------------------------------------- */
  /*  Around an encounter                         */
  /* -------------------------------------------- */

  /** What a character's gear takes off strain it does not choose to suffer: `{less, name}`. */
  static strainLess(actor) {
    if (!this.enabled) return null;
    const found = worn(actor, /Reduce strain suffered involuntarily by (\d+)/i)[0];
    return found ? { less: nat(found.match[1]), name: found.name } : null;
  }

  /** Bio-Support Dispenser: wounds healed with the strain at the end of an encounter. */
  static async encounterEnd(actors) {
    if (!this.enabled) return;
    for (const actor of actors) {
      if (!worn(actor, /healing strain at end of encounter, also heal/i).length) continue;
      const parts = [...worn(actor, /healing strain at end of encounter, also heal (\d+) wound/i), ...worn(actor, /Heal (\d+) additional wound at end of encounter/i)];
      const heal = Math.min(nat(actor.system?.stats?.wounds?.value), parts.reduce((sum, part) => sum + nat(part.match[1]) * part.count, 0));
      if (!heal) continue;
      await applyToTargetActor(actor, { type: "damage", path: "system.stats.wounds.value", delta: -heal, floor: true });
      await postLines([t("Done.bioSupport", { name: actor.name, item: parts[0].name, count: heal })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-heart-pulse" });
    }
  }

  /** Bio-Support Dispenser's stimpack, and a Koromondian vest's damage on a Critical Injury. */
  static register() {
    CheckOutcome.define("selfRepair", async ({ actorUuid, itemUuid }, { ffg }) => {
      const [actor, item] = await Promise.all([fromUuid(actorUuid), fromUuid(itemUuid)]);
      if (!actor || !item || !(nat(ffg.success) > 0)) return;
      await ItemDamage.repair(item);
      await postLines([t("Done.selfRepair", { item: item.name })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-screwdriver-wrench" });
    });
    CheckOutcome.define("surge", async ({ actorUuid, title, itemIds }, { ffg }) => {
      const actor = await fromUuid(actorUuid);
      const down = itemIds.map((id) => actor?.items.get(id)).filter((item) => item?.flags?.starwarsffg?.ionDisabled);
      if (!down.length || !(nat(ffg.success) > 0)) return;
      const chosen = await askChoices({ title, hint: t("Ask.surge"), choices: down.map((item) => ({ value: item.id, label: item.name, checked: true })), max: down.length });
      const items = down.filter((item) => chosen?.values.includes(item.id));
      if (!items.length || !(await chargeStrain(actor, items.length * 2))) return;
      for (const item of items) await IonRules.setDisabled(actor, item, false);
      await postLines([t("Done.surge", { name: actor.name, items: items.map((item) => item.name).join(", "), count: items.length * 2 })], { speaker: ChatMessage.getSpeaker({ actor }), icon: "fa-solid fa-plug-circle-bolt" });
    });
    Hooks.on("updateActor", async (actor, change, options, userId) => {
      if (options?.ffgOutcomeUndo || userId !== game.user.id || !this.enabled || !["character", "nemesis", "rival"].includes(actor.type)) return;
      const wounds = foundry.utils.getProperty(change, "system.stats.wounds.value");
      const before = options.ffgWoundsBefore?.[actor.id] ?? options.ffgWoundsBefore;
      const max = nat(actor.system?.stats?.wounds?.max);
      if (wounds === undefined || !(nat(wounds) > max) || (Number.isFinite(Number(before)) && Number(before) > max)) return;
      const part = worn(actor, /First time wounds exceed threshold in an encounter/i)[0];
      if (!part || MedicalItems.refuses(actor, "stim") || TalentUses.used(actor, slug(part.name), "encounter")) return;
      await stampUse(actor, part.name, "encounter");
      await MedicalItems.apply(actor, "stim", actor);
    });
    Hooks.on("createItem", async (item, options, userId) => {
      if (options?.ffgOutcomeUndo || userId !== game.user.id || item.type !== "criticalinjury" || !(item.parent instanceof Actor) || !this.enabled) return;
      const part = worn(item.parent, /suffers Critical Injury, armor suffers minor damage/i, ["armour"])[0];
      if (part) await ItemDamage.damage(part.item, 1);
    });
  }

  /* -------------------------------------------- */
  /*  Vehicles                                    */
  /* -------------------------------------------- */

  /** The lines of a vehicle's attachments that match. */
  static vehicle(vehicle, pattern) {
    if (!this.enabled || vehicle?.type !== "vehicle") return [];
    return [...vehicle.items].filter((item) => item.type === "shipattachment" && !item.flags?.starwarsffg?.ionDisabled && item.flags?.starwarsffg?.itemDamage !== "Major").flatMap((item) => find(item, pattern));
  }

  /** What makes a vehicle smaller to shoot at: countermeasures, nightshadow coating. */
  static smaller(vehicle) {
    const found = [...this.vehicle(vehicle, /silhouette as one smaller when being fired upon/i), ...this.vehicle(vehicle, /Reduce the ship's silhouette by 1 in combat/i)];
    return found.length;
  }

  /** Dice on a ship weapon's attack, into the extras of helpers/talent-combat.js. */
  static gunnery(vehicle, weapon, targets, out) {
    if (!this.enabled || !vehicle) return;
    const name = `${weapon?.name ?? ""}`;
    const say = (part, line, count = 1) => out.lines.push(`${part.name}: ${t(`Line.${line}`, { count })}`);
    if (/laser/i.test(name)) for (const part of this.vehicle(vehicle, /automatic \[AD\] to combat checks made with the ship's laser/i)) {
      out.advantage = nat(out.advantage) + 1;
      say(part, "advantage");
    }
    const missile = /missile|rocket|torpedo/i.test(name) || qualityRank(weapon, "Guided") > 0;
    let setback = 0;
    let upgrades = 0;
    for (const token of targets) {
      let own = 0;
      let harder = 0;
      const far = token.band && !["engaged", "close"].includes(token.band);
      const count = (part, dice) => {
        own += dice;
        say(part, "setback", dice);
      };
      if (missile) for (const part of this.vehicle(token.actor, /^Adds? \[SE\] to all Gunnery checks made using missiles/i)) count(part, 1);
      for (const part of this.vehicle(token.actor, /^Adds? \[SE\] on Gunnery checks targeting vessel/i)) count(part, 1);
      if (far !== false) {
        for (const part of this.vehicle(token.actor, /^Adds? \[SE\] to combat checks targeting ship at Short range/i)) count(part, 1);
        for (const part of this.vehicle(token.actor, /difficulty of all combat checks once against the ship/i)) {
          harder += 1;
          say(part, "upgradeDifficulty");
        }
      }
      setback = Math.max(setback, own);
      upgrades = Math.max(upgrades, harder);
    }
    if (setback) out.setback = nat(out.setback) + setback;
    if (upgrades) out.upgradeDifficulty = nat(out.upgradeDifficulty) + upgrades;
  }

  /** Dice on slicing another vehicle: `{advantage, setback, upgradeDifficulty, names}`. */
  static slicing(vehicle, target) {
    const out = { advantage: 0, setback: 0, upgradeDifficulty: 0, names: [] };
    const lay = (parts, field, count = 1) => {
      if (!parts.length) return;
      out[field] += count * parts.length;
      out.names.push(...parts.map((part) => part.name));
    };
    lay(this.vehicle(vehicle, /automatic \[AD\] to Computers checks made to slice enemy/i), "advantage");
    lay(this.vehicle(target, /difficulty of all Computers checks made to slice the ship's computer system once/i), "upgradeDifficulty");
    lay(this.vehicle(target, /checks made to gain unauthorized access to the ship twice/i), "upgradeDifficulty", 2);
    lay(this.vehicle(target, /^Adds? \[SE\] to Computers (?:and Skulduggery )?checks made to (?:slice the ship|gain unauthorized)/i), "setback");
    out.names = [...new Set(out.names)];
    return out;
  }

  /** Enhanced Hyperspace Shields on an Astrogation check. */
  static jump(vehicle) {
    return { downgrade: this.vehicle(vehicle, /Downgrade difficulty of Astrogation checks/i).length, remsetback: this.vehicle(vehicle, /Remove \[SE\] from Astrogation checks/i).length };
  }

  /** Whether Auto-fire from this vehicle adds no difficulty (Predictive Targeting Array). */
  static freeAutoFire(vehicle) {
    return this.vehicle(vehicle, /auto-fire attack, do not increase difficulty/i).length > 0;
  }

  /** What a vehicle brings to a collision: more defence when it starts one, less on the Critical Hit. */
  static collision(vehicle) {
    const defence = this.vehicle(vehicle, /defense as (\d+) higher when instigating a collision/i).reduce((sum, part) => sum + nat(part.match[1]), 0) + this.vehicle(vehicle, /Add (\d+) more defense when instigating a collision/i).reduce((sum, part) => sum + nat(part.match[1]) * part.count, 0);
    const crit = this.vehicle(vehicle, /Reduce Critical Hit result from collision by (\d+)/i).reduce((sum, part) => sum + nat(part.match[1]) * part.count, 0);
    return { defence, crit };
  }

  /** What a lightsaber's crystal does for Deflect: damage sent back (Etaan), strain and threat saved (Solari). */
  static saber(actor) {
    if (!this.enabled) return { reflectDamage: 0, reflectStrain: 0 };
    const found = (pattern) => worn(actor, pattern, ["weapon"]);
    const etaan = found(/Improved Reflect talent to inflict an automatic hit, increase damage by (\d+)/i);
    const solari = found(/Reduce strain from Reflect incidental by (\d+)/i);
    return {
      reflectDamage: etaan.reduce((sum, part) => sum + nat(part.match[1]), 0),
      reflectStrain: solari.reduce((sum, part) => sum + nat(part.match[1]), 0),
    };
  }

  /** Whether an attack's weapon keeps its target from using Parry (this system's Block): Flickerphase Blade. */
  static noParry(itemData) {
    return this.enabled ? find(this.live(itemData), /targets cannot use the Parry incidental/i)[0]?.name ?? null : null;
  }

  /** Guarded Stance with a droid brain watching: more defence. */
  static async guarded(actor) {
    const parts = this.enabled ? worn(actor, /Increase Defense by (\d+) when taking Guarded Stance/i) : [];
    if (!parts.length) return;
    const value = String(parts.reduce((sum, part) => sum + nat(part.match[1]), 0));
    await mark(actor, { key: "talent-gear-guarded", name: parts[0].name, img: "icons/svg/shield.svg", changes: ["melee", "ranged"].map((kind) => ({ key: `system.stats.defence.${kind}`, type: AE_TYPES.ADD, value })), life: { untilEndOfNextTurn: true } });
  }

}
