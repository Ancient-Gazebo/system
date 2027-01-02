/**
 * What each Force power can do on its roll card, for helpers/force-effects.js: one entry per power, by its name without
 * "(Respec)" and punctuation. An entry reads the context (what was activated, with which pips, the check's successes) and
 * returns the buttons that make sense for it: `{key, label, icon, run, hint, again, anyway}`.
 *
 *   run(ctx)  does it; resolves to `{line, targets, marks}` for the card, or null when nothing was done
 *   again     may be pressed more than once
 *   anyway    may be pressed though the combined check failed
 *
 * What stays with the table is not here: visions, emotions, terrain, what a creature or an illusion does.
 */
import ForceEffects, { BANDS, asGM, askForm, flagsOf, forceMax, gainConflict, harm, holding, namesOf, nat, norm, pick, powerKind, put, putAll, skillOptions, t, targetOf } from "./force-effects.js";
import ForcePowers from "./force-powers.js";
import ForceChecks from "./force-checks.js";
import ForcePoints from "./force-points.js";
import TalentAutomation from "./talent-automation.js";
import RangeBands from "./range-bands.js";
import ItemDamage from "./item-damage.js";
import IonRules from "./ion.js";
import TalentUses from "./talent-uses.js";
import { askChoices, askCount, chargeStrain, targetsOf, tokenOf, tokensNear } from "./talent-combat.js";
import { charOf, rankOf, skillChanges, skillKeyOf } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { CONCEALED } from "./attack-modifiers.js";
import { MARKER, STATUS, findStatusEffect, isCounterIcon, temporaryStatusEffects } from "./status-effects.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { getGroupCount } from "./minions.js";
import { GuardedDialogV2 as DialogV2 } from "./dialog-helpers.js";

const CHARACTERISTICS = ["Brawn", "Agility", "Intellect", "Cunning", "Willpower", "Presence"];
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];

const say = (key, data) => t(`Done.${key}`, data);
const act = (key, icon, run, extra = {}) => ({ key, label: t(`Do.${key}`, extra.data), icon: `fa-solid fa-${icon}`, run, ...extra });
const add = (key, value) => ({ key, type: AE_TYPES.ADD, value: String(value) });
const skillName = (actor, key) => game.i18n.localize(actor.system?.skills?.[key]?.label ?? key);
const isDroid = (actor) => actor.type !== "vehicle" && TalentAutomation.isDroid(actor);
const isVehicle = (actor) => actor.type === "vehicle";
const isLiving = (actor) => !isVehicle(actor) && !isDroid(actor);
const defenceChanges = (count) => [add("system.stats.defence.melee", count), add("system.stats.defence.ranged", count)];
/** Changes on every skill of a target. */
const onSkills = (fields) => (target) => Object.entries(fields).flatMap(([field, value]) => (value ? skillChanges(target.actor, field, value) : []));
/** "1 success, 1 advantage" */
const symbols = (values) => Object.entries(values).filter(([, count]) => count).map(([symbol, count]) => `${count} ${t(`Symbol.${symbol}`)}`).join(", ");
/** A use of an upgrade by its half's name, or by no name where the text gives none. */
const half = (ctx, name, label) => ctx.records(name).filter((record) => !record.label || norm(record.label) === norm(label)).length;
const onlyLight = (ctx) => ctx.points > 0 && !ctx.dark;
const onlyDark = (ctx) => ctx.points > 0 && !ctx.light;

/** Whom an earlier effect of this card was put on. */
async function affected(ctx, ...keys) {
  const uuids = new Set(ctx.applied.filter((entry) => entry.itemId === ctx.power.id && keys.includes(entry.key)).flatMap((entry) => (entry.marks?.length ? entry.marks.map((mark) => mark.uuid) : entry.to ?? [])));
  uuids.delete(ctx.actor.uuid);
  const actors = await Promise.all([...uuids].map((uuid) => fromUuid(uuid)));
  return actors.filter(Boolean).map((actor) => targetOf(actor));
}

/** The one or several statuses of a target to end. */
export async function endStatuses(target, max, title) {
  const effects = temporaryStatusEffects(target.actor).filter((effect) => !String(flagsOf(effect).tool ?? "").match(/^talent-f[px]-/) || flagsOf(effect).forceFx?.user !== target.actor.uuid);
  const list = effects.filter((effect) => !isCounterIcon(effect) && !String(flagsOf(effect).tool ?? "").startsWith("talent-fp-"));
  if (!list.length) return ui.notifications.warn(t("Errors.NoStatus", { name: target.name })) && null;
  const answer = await askChoices({ title, hint: t("Ask.Status", { name: target.name, max }), max, choices: list.map((effect, index) => ({ value: effect.id, label: effect.name, checked: index === 0 && list.length === 1 })) });
  if (!answer?.values.length) return null;
  const names = [];
  for (const id of answer.values) if (await asGM("endEffect", { actorUuid: target.actor.uuid, effectId: id }, target.actor.isOwner)) names.push(list.find((effect) => effect.id === id).name);
  return names;
}

/** A critical injury of a target, to heal or ignore. */
export async function pickCrits(actor, severity, max, title, filter = () => true) {
  const list = actor.items.filter((item) => ["criticalinjury", "criticaldamage"].includes(item.type) && nat(item.system?.severity) <= severity && filter(item));
  if (!list.length) return ui.notifications.warn(t("Errors.NoCrit", { name: actor.name, severity })) && null;
  const answer = await askChoices({ title, hint: t("Ask.Crit", { max }), max, choices: list.map((item, index) => ({ value: item.id, label: `${item.name} (${nat(item.system?.severity)})`, checked: index < max && list.length <= max })) });
  return answer?.values.length ? answer.values.map((id) => actor.items.get(id)).filter(Boolean) : null;
}

async function rollCrit(ctx, target, bonus) {
  const { ApplyCrit } = await import("./apply-crit.js");
  if (target.actor.type === "minion") await applyToTargetActor(target.actor, { type: "kill-minion" });
  else await ApplyCrit.openRoller(target.actor, { bonus, sourceMessageId: ctx.message?.id ?? null });
}

/** "Once per character per encounter" (Imbue, Exhaust): a second use is pointed out, and left to the table. */
async function oncePerEncounter(ctx, key, targets) {
  const period = TalentUses.period("encounter");
  const known = ctx.actor.flags?.starwarsffg?.forceOnce?.[key];
  const before = known?.period === period ? known.uuids ?? [] : [];
  const again = targets.filter((target) => before.includes(target.actor.uuid));
  if (again.length) ui.notifications.warn(t("Errors.OncePerEncounter", { names: namesOf(again), power: ctx.power.name }));
  if (ctx.actor.isOwner) await ctx.actor.update({ [`flags.starwarsffg.forceOnce.${key}`]: { period, uuids: [...new Set([...before, ...targets.map((target) => target.actor.uuid)])] } });
}

/** The marker holding an activation's committed dice. */
const holdOf = (ctx, record) => ctx.actor.effects.find((effect) => record?.tool && flagsOf(effect).tool === record.tool) ?? null;
/** The committed uses of an upgrade that still hold dice nothing has been chosen for. */
const openHolds = (ctx, name) => ctx.records(name).filter((record) => record.tool && holdOf(ctx, record) && !flagsOf(holdOf(ctx, record)).forceChosen);
const chosen = (ctx, record, flags = {}) => holdOf(ctx, record).update({ flags: { starwarsffg: { forceChosen: true, ...flags } } });

/* -------------------------------------------- */
/*  The powers                                  */
/* -------------------------------------------- */

function alter(ctx) {
  const both = ctx.count("Earth and Sky") > 0;
  const terrain = both || ctx.basics.some((record) => /terrain/i.test(record.text ?? ""));
  const air = both || ctx.basics.some((record) => /concealment/i.test(record.text ?? ""));
  let band = "short";
  if (ctx.count("Range")) band = ctx.has("Range (Improved)") ? "long" : "medium";
  const excluded = ctx.count("Strength") * ctx.fr * (ctx.has("Strength (Improved)") ? 2 : 1);
  const hint = excluded ? t("Hint.Excluded", { count: excluded }) : null;
  const stacks = ctx.has("Firm Earth, Dark Sky") ? 2 : 1;
  const everyone = (side = "any") => pick(ctx, { max: Infinity, band, side, self: true, area: "self", hint });
  return [
    air && act("conceal", "smog", async () => {
      const targets = await everyone();
      if (!targets) return null;
      const marks = await putAll(ctx, targets, (target) => ({ key: "conceal", name: t("Mark.conceal", { count: stacks }), changes: skillChanges(target.actor, "boost", stacks, ["stealth"]), flags: { forceConceal: stacks, forceSituation: [{ side: "against", attack: true, ranged: true, add: { setback: stacks } }, { side: "against", skills: ["perception", "vigilance"], add: { setback: stacks } }] }, life: { untilEndOfNextTurn: true, turnOf: ctx.actor.uuid } }));
      return { line: say("conceal", { names: namesOf(targets), count: stacks }), targets, marks };
    }),
    air && act("unconceal", "wind", async () => {
      const targets = await everyone();
      if (!targets) return null;
      const lifted = [];
      for (const target of targets) {
        if (findStatusEffect(target.actor, CONCEALED)) await applyToTargetActor(target.actor, { type: "remove-status", statusId: CONCEALED });
        else if (holding(target.actor, "forceConceal").length) await applyToTargetActor(target.actor, { type: "remove-marker", key: "talent-fx-conceal" });
        else continue;
        lifted.push(target);
      }
      return { line: lifted.length ? say("unconceal", { names: namesOf(lifted) }) : null, targets: lifted };
    }),
    terrain && act("terrain", "mountain", async () => {
      const targets = await everyone();
      if (!targets) return null;
      return { line: say("terrain", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "terrain", name: t("Mark.terrain") }) };
    }),
    ctx.count("Choked Breath") && act("corrosive", "skull-crossbones", async () => {
      const targets = await pick(ctx, { max: Infinity, band, self: true, area: "self", hint: t("Ask.Point") });
      if (!targets) return null;
      for (const target of targets) if (!(await asGM("corrosive", { actorUuid: target.actor.uuid, rating: ctx.fr }))) return ui.notifications.warn(t("Errors.NoHazards")) && null;
      // the marker holds it for as long as the power: the hazard goes with it
      const marks = await putAll(ctx, targets, { key: "corrosive", name: t("Mark.corrosive"), flags: { forceHazard: "corrosive" } });
      return { line: say("corrosive", { names: namesOf(targets), rating: ctx.fr }), targets, marks };
    }, { again: true }),
    ctx.count("Oppressive Force") && act("oppress", "weight-hanging", async () => {
      const targets = await pick(ctx, { max: Infinity, band, side: "enemy", area: true, hint });
      if (!targets) return null;
      return { line: say("oppress", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, (target) => ({ key: "oppress", name: t("Mark.oppress"), changes: skillChanges(target.actor, "upgradeDifficulty", 1) })) };
    }),
    ctx.has("Mastery") && ctx.basics.length && (onlyLight(ctx) || onlyDark(ctx)) && act("nexus", "yin-yang", async () => {
      const light = onlyLight(ctx) ? 1 : 0;
      const target = targetOf(ctx.actor);
      return { line: say(light ? "nexusLight" : "nexusDark"), marks: [await put(ctx, target, { key: "nexus", name: t(light ? "Mark.nexusLight" : "Mark.nexusDark"), flags: { forceArea: { band, light, dark: 1 - light } } })] };
    }),
  ];
}

function battleMeditation(ctx) {
  const unify = ctx.mode("Unify") > 0;
  const isolate = ctx.mode("Isolate") > 0;
  const max = ctx.char("Presence") * (1 + ctx.count("Magnitude"));
  const band = ctx.count("Range (Improved)") ? null : BANDS[Math.min(4, 2 + ctx.count("Range"))];
  const rallied = ctx.check?.id === "rally" && ctx.net > 0;
  const who = async (key, side) => {
    const own = await affected(ctx, key);
    return own.length ? own : pick(ctx, { max, band, side, area: true });
  };
  const spread = (label) => {
    const strong = half(ctx, "Strength", label) > 0;
    return { main: (strong ? 1 : 0) + half(ctx, "Strength (Improved)", label), minor: strong ? 0 : 1 };
  };
  const planetary = async () => (ctx.count("Range (Improved)") ? [await put(ctx, targetOf(ctx.actor), { key: "bm-planetary", name: t("Mark.planetary"), flags: { forceTick: { strain: 3 } } })] : []);
  return [
    unify && act("unify", "people-group", async () => {
      const targets = await pick(ctx, { max, band, side: "ally", self: true, area: true });
      if (!targets) return null;
      const { main, minor } = spread("Unify");
      const marks = await putAll(ctx, targets, (target) => ({ key: "bm-unify", name: t("Mark.unify"), changes: onSkills({ success: main, advantage: minor })(target) }));
      if (ctx.dark) {
        // not cumulative within an encounter: whoever has it keeps the one
        for (const target of targets) {
          if (charOf(target.actor, "Willpower") > 1 && !target.actor.effects.some((effect) => flagsOf(effect).tool === "talent-fx-bm-will")) await put(ctx, target, { key: "bm-will", name: t("Mark.willpower"), changes: [add("system.characteristics.Willpower.value", -1)], life: { encounter: true }, sustain: false });
        }
      }
      marks.push(...(await planetary()));
      return { line: say(ctx.dark ? "unifyDark" : "unify", { names: namesOf(targets), dice: symbols({ success: main, advantage: minor }) }), targets, marks };
    }),
    isolate && act("isolate", "people-arrows", async () => {
      const targets = await pick(ctx, { max, band, side: "enemy", area: true });
      if (!targets) return null;
      const { main, minor } = spread("Isolate");
      const marks = await putAll(ctx, targets, (target) => ({ key: "bm-isolate", name: t("Mark.isolate"), changes: onSkills({ failure: main, threat: minor })(target) }));
      marks.push(...(await planetary()));
      return { line: say("isolate", { names: namesOf(targets), dice: symbols({ failure: main, threat: minor }) }), targets, marks };
    }),
    unify && onlyLight(ctx) && ctx.has("Skill Shared / Skill Taken") && act("skillShared", "graduation-cap", async () => {
      const targets = await who("unify", "ally");
      if (!targets) return null;
      const answer = await askForm(t("Do.skillShared"), "", [{ name: "skill", label: t("Field.Skill"), options: skillOptions(targets[0].actor), value: null }]);
      if (!answer) return null;
      const best = Math.max(...targets.map((target) => rankOf(target.actor, answer.skill)));
      const marks = await putAll(ctx, targets, (target) => ({ key: "bm-skill", name: t("Mark.skillShared", { skill: skillName(targets[0].actor, answer.skill) }), changes: best > rankOf(target.actor, answer.skill) ? [add(`system.skills.${skillKeyOf(target.actor, answer.skill)}.rank`, best - rankOf(target.actor, answer.skill))] : [] }));
      return { line: say("skillShared", { names: namesOf(targets), skill: skillName(targets[0].actor, answer.skill), count: best }), targets, marks };
    }),
    isolate && onlyDark(ctx) && ctx.has("Skill Shared / Skill Taken") && act("skillTaken", "graduation-cap", async () => {
      const targets = await who("isolate", "enemy");
      if (!targets) return null;
      const answer = await askForm(t("Do.skillTaken"), "", [{ name: "skill", label: t("Field.Skill"), options: skillOptions(ctx.actor), value: null }]);
      if (!answer) return null;
      const lose = (target) => {
        const rank = rankOf(target.actor, answer.skill);
        return rank > 1 ? Math.max(1, Math.floor(rank / 2)) - rank : 0;
      };
      const marks = await putAll(ctx, targets, (target) => ({ key: "bm-skill", name: t("Mark.skillTaken", { skill: skillName(ctx.actor, answer.skill) }), changes: lose(target) ? [add(`system.skills.${skillKeyOf(target.actor, answer.skill)}.rank`, lose(target))] : [] }));
      marks.push(await put(ctx, targetOf(ctx.actor), { key: "bm-skill", name: t("Mark.skillTaken", { skill: skillName(ctx.actor, answer.skill) }), changes: [add(`system.skills.${answer.skill}.rank`, 1)] }));
      return { line: say("skillTaken", { names: namesOf(targets), skill: skillName(ctx.actor, answer.skill) }), targets, marks };
    }),
    unify && rallied && act("rally", "heart", async () => {
      const targets = await who("unify", "ally");
      if (!targets) return null;
      const healed = await harm(targets, "strain", -Math.max(0, ctx.char("Presence") - ctx.dark));
      return { line: say("strainHealed", { names: healed.join(", ") || "-" }), targets };
    }),
    isolate && rallied && act("rout", "person-running", async () => {
      const targets = ((await who("isolate", "enemy")) ?? []).filter((target) => target.actor.type === "minion");
      if (!targets.length) return ui.notifications.warn(t("Errors.NoMinions")) && null;
      const lines = [];
      for (const target of targets) {
        const leaving = Math.floor(nat(getGroupCount(target.actor)?.alive) / 2);
        for (let i = 0; i < leaving; i++) await applyToTargetActor(target.actor, { type: "kill-minion" });
        lines.push(`${target.name} (${leaving})`);
      }
      return { line: say("rout", { names: lines.join(", ") }), targets };
    }),
    unify && ctx.has("Mastery") && act("unifyMastery", "jedi", async () => {
      const targets = await who("unify", "ally");
      if (!targets) return null;
      const helpers = [targetOf(ctx.actor), ...targets].filter((target) => forceMax(target.actor) > nat(target.actor.system?.stats?.forcePool?.value));
      const answer = await askChoices({ title: t("Do.unifyMastery"), hint: t("Ask.Lend"), choices: helpers.map((target) => ({ value: target.actor.uuid, label: target.name })), extra: `<div class="form-group"><label>${t("Field.Ally")}</label><select name="ally">${targets.map((target) => `<option value="${target.actor.uuid}">${foundry.utils.escapeHTML(target.name)}</option>`).join("")}</select></div>` });
      if (!answer?.values.length) return null;
      const lent = helpers.filter((target) => answer.values.includes(target.actor.uuid));
      const release = [];
      for (const target of lent) {
        await chargeStrain(target.actor, 2);
        const tool = await ForcePowers._commit(target.actor, { itemId: null, power: ctx.power.name, img: ctx.power.img, key: "mastery", name: "Mastery", dice: 1, text: "" });
        release.push({ actorUuid: target.actor.uuid, tool });
      }
      const ally = targets.find((target) => target.actor.uuid === answer.form.ally);
      const mark = await put(ctx, ally, { key: "bm-force", name: t("Mark.lent", { count: lent.length }), flags: { forceCheck: { force: lent.length, once: true }, forceEnds: { release } }, life: { encounter: true }, sustain: false });
      return { line: say("unifyMastery", { name: ally.name, names: namesOf(lent) }), targets: [ally], marks: [mark] };
    }),
    isolate && ctx.has("Mastery") && act("despair", "face-dizzy", async () => {
      const targets = await pick(ctx, { max: 1, band });
      if (!targets) return null;
      const marks = await putAll(ctx, targets, { key: "bm-despair", name: t("Mark.despair"), flags: { forceSituation: [{ side: "own", add: { despair: 1 }, use: "once" }], forceEnds: {} }, life: { encounter: true }, sustain: false });
      return { line: say("despair", { names: namesOf(targets) }), targets, marks };
    }),
  ];
}

function bind(ctx) {
  if (!ctx.basics.length) return [];
  const max = 1 + ctx.count("Magnitude") * (ctx.has("Magnitude (Improved)") ? Math.ceil(ctx.char("Willpower") / 2) : 1);
  const band = ctx.band("short");
  const size = Math.min(4, 1 + ctx.count("Strength"));
  const held = async () => {
    const own = await affected(ctx, "bind");
    return own.length ? own : pick(ctx, { max, band });
  };
  return [
    act("bind", "link", async () => {
      const targets = await pick(ctx, { max, band });
      if (!targets) return null;
      const large = targets.filter((target) => nat(ForceChecks.silhouette(target)) > size);
      if (large.length) ui.notifications.warn(t("Errors.Silhouette", { names: namesOf(large), size }));
      const marks = await putAll(ctx, targets, { statusId: STATUS.immobilized });
      const hurt = ctx.dark ? await harm(targets.filter((target) => !isVehicle(target.actor)), "wounds", ctx.points) : [];
      if (ctx.dark) hurt.push(...(await harm(targets.filter((target) => isVehicle(target.actor)), "strain", ctx.points)));
      return { line: say(hurt.length ? "bindDark" : "bind", { names: namesOf(targets), hurt: hurt.join(", ") }), targets, marks };
    }),
    ctx.count("Confounding Bindings") && act("confound", "face-dizzy", async () => {
      const targets = await held();
      if (!targets) return null;
      return { line: say("setback", { names: namesOf(targets), count: 2 }), targets, marks: await putAll(ctx, targets, (target) => ({ key: "bind-confound", name: t("Mark.confound"), changes: skillChanges(target.actor, "setback", 2) })) };
    }),
    ctx.count("Oppressive Stasis") && act("stasis", "heart-crack", async () => {
      const targets = await held();
      if (!targets) return null;
      const strain = ctx.char("Willpower");
      return { line: say("strainPerAction", { names: namesOf(targets), count: strain }), targets, marks: await putAll(ctx, targets, { key: "bind-stasis", name: t("Mark.strainPerAction", { count: strain }), flags: { strainPerAction: strain } }) };
    }),
    ctx.check?.id === "stagger" && onlyLight(ctx) && act("stagger", "hand-fist", async () => {
      const targets = await pick(ctx, { max: 1, band });
      if (!targets) return null;
      return { line: say("stagger", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, (target) => ({ statusId: MARKER.staggered, life: { untilEndOfNextTurn: true, turnOf: target.actor.uuid }, sustain: false })) };
    }),
    ctx.check?.id === "stagger" && ctx.dark > 0 && act("crit", "skull", async () => {
      const targets = await pick(ctx, { max: 1, band });
      if (!targets) return null;
      await rollCrit(ctx, targets[0], 10 * ctx.points);
      return { line: say("crit", { names: namesOf(targets), bonus: 10 * ctx.points }), targets };
    }, { data: { bonus: 10 * ctx.points } }),
  ];
}

function burstOfSpeed(ctx) {
  if (!ctx.basics.length) return [];
  return [
    act("burst", "person-running", async () => {
      const target = targetOf(ctx.actor);
      const defence = ctx.count("Control: Perceive");
      const surge = ctx.has("Control: Surge");
      const marks = [await put(ctx, target, {
        key: "burst",
        name: t(ctx.count("Control: Focus") ? "Mark.burstAny" : "Mark.burst"),
        changes: defence ? defenceChanges(defence) : [],
        flags: { ...(surge ? { forceOption: { label: t("Dialog.Surge"), skills: ["coordination"], orAttack: true, strain: 1, max: Math.ceil(ctx.fr / 2), add: { boost: 1 }, period: "round" } } : {}), ...(ctx.has("Control: Evasion") ? { forceImmune: [STATUS.immobilized] } : {}) },
      })];
      if (ctx.has("Control: Evasion") && findStatusEffect(ctx.actor, STATUS.immobilized)) await applyToTargetActor(ctx.actor, { type: "remove-status", statusId: STATUS.immobilized });
      return { line: say(defence ? "burstDefence" : "burst", { name: ctx.actor.name, count: defence }), targets: [target], marks };
    }),
  ];
}

function commune(ctx) {
  return [
    ctx.check?.id === "command" && act("command", "paw", async () => {
      const targets = await pick(ctx, { max: 1 + ctx.count("Magnitude") * (ctx.has("Magnitude (Improved)") ? ctx.fr : 1), band: ctx.band("short"), filter: (actor) => !actor.hasPlayerOwner });
      if (!targets) return null;
      const lines = [];
      for (const target of targets) {
        if (!target.token) continue;
        const value = await asGM("disposition", { tokenUuid: target.token.document.uuid, steps: nat(ctx.ffg.triumph) ? 2 : 1 });
        if (value !== null) lines.push(`${target.name} (${t(value >= 1 ? "Mood.Friendly" : value === 0 ? "Mood.Neutral" : "Mood.Hostile")})`);
      }
      return { line: lines.length ? say("command", { names: lines.join(", ") }) : null, targets };
    }),
  ];
}

/** The qualities each of Conjure's upgrades may put on a weapon, one for every time it is activated. */
const CONJURED = { guard: [["Defensive", 1], ["Deflection", 1], ["Stun", 4]], danger: [["Burn", 3], ["Pierce", 3], ["Vicious", 3]] };

/**
 * A dialog with Conjure's qualities, where no more can be ticked than were paid for.
 * @param {object} spec  `left` = how many of each group are still to be chosen, `had` = qualities the weapon has, `strength`
 *                       = uses of Strength not given to an object yet
 * @returns {Promise<?{form: object, picked: {name: string, rank: number, group: string}[], strength: number, mercy: boolean}>}
 */
async function askConjured({ title, hint, left, had = [], strength = 0, extra = "", boxes = "" }) {
  const groups = Object.entries(CONJURED).filter(([group]) => left[group] > 0);
  const lists = groups.map(([group, list]) => `<fieldset class="ffg-conjure-group" data-group="${group}" data-max="${left[group]}"><legend>${foundry.utils.escapeHTML(t(`Ask.Conjure${group === "guard" ? "Guard" : "Danger"}`, { count: left[group] }))}</legend>${list
    .map(([name, rank]) => `<label class="ffg-talent-choice" style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="${group}" value="${name}" ${had.includes(name) ? 'disabled data-had="1"' : ""} /> ${name} ${rank}${had.includes(name) ? ` <i>(${t("Ask.ConjureHad")})</i>` : ""}</label>`)
    .join("")}</fieldset>`).join("");
  const power = strength ? `<div class="form-group"><label>${t("Field.ConjureStrength", { count: strength })}</label><input type="number" name="strength" min="0" max="${strength}" step="1" value="${strength}" /></div>` : "";
  const answer = await DialogV2.prompt({
    window: { title },
    classes: ["dialog", "starwarsffg"],
    content: `<p class="notes">${foundry.utils.escapeHTML(hint)}</p>${extra}<div class="ffg-conjure-weapon">${lists}${boxes}</div>${power}`,
    render: (_event, dialog) => {
      const paint = () => {
        // a tool takes no qualities
        const tool = dialog.element.querySelector("[name=kind]")?.value === "tool";
        const weapon = dialog.element.querySelector(".ffg-conjure-weapon");
        if (weapon) weapon.style.display = tool ? "none" : "";
        for (const group of dialog.element.querySelectorAll(".ffg-conjure-group")) {
          const inputs = [...group.querySelectorAll("input")];
          const full = inputs.filter((input) => input.checked).length >= Number(group.dataset.max);
          for (const input of inputs) {
            input.disabled = !!input.dataset.had || (full && !input.checked);
            // sheet themes do not show a box as locked
            input.closest("label").style.opacity = input.disabled ? "0.45" : "";
          }
        }
      };
      dialog.element.addEventListener("change", paint);
      paint();
    },
    ok: {
      label: game.i18n.localize("SWFFG.TalentCombat.Confirm"),
      callback: (_event, button) => {
        const { form } = button;
        const weapon = form.elements.kind?.value !== "tool";
        const picked = weapon ? groups.flatMap(([group, list]) => [...form.querySelectorAll(`input[name=${group}]:checked`)].slice(0, left[group]).map((input) => ({ name: input.value, rank: list.find(([name]) => name === input.value)[1], group }))) : [];
        return { picked, strength: Math.min(strength, nat(form.elements.strength?.value)), mercy: weapon && !!form.elements.mercy?.checked, form: { name: form.elements.name?.value ?? "", kind: form.elements.kind?.value ?? "", item: form.elements.item?.value ?? "" } };
      },
    },
    rejectClose: false,
  });
  return answer && typeof answer === "object" ? answer : null;
}

function conjure(ctx) {
  const total = ctx.basics.length ? 1 + ctx.count("Magnitude") : 0;
  const own = ctx.applied.filter((entry) => ["conjure", "imbueWeapon"].includes(entry.key) && entry.itemId === ctx.power.id);
  const made = own.filter((entry) => entry.key === "conjure").length;
  // each activation is one quality on one weapon, or one step of Strength on one object, chosen once for all of them
  // (with everything ended, what was added to it is free again too)
  const spent = (field) => (made ? own : []).reduce((sum, entry) => sum + nat(entry.spent?.[field]), 0);
  const left = { guard: Math.max(0, ctx.count("Protective Weapon") - spent("guard")), danger: Math.max(0, ctx.count("Dangerous Weapon") - spent("danger")) };
  const strength = Math.max(0, ctx.count("Strength") - spent("strength"));
  const empowered = ctx.count("Empowered Implement") > spent("empowered");
  const imbued = ctx.count("Imbued Implement") > spent("imbued");
  /** "another Force user" */
  const another = (actor) => actor.uuid !== ctx.actor.uuid && forceMax(actor) > 0;
  /** What one object only has of the upgrades activated: the first use, and the rating of another Force user who holds it. */
  const once = async (holder, uuid, name, id, weapon) => {
    const marks = [];
    const gives = { empowered: empowered && weapon ? 1 : 0, imbued: imbued && another(holder.actor) ? 1 : 0 };
    if (gives.empowered) marks.push(await put(ctx, holder, { key: `conjure-first-${id}`, name: t("Mark.firstUse", { name }), flags: { forceSituation: [{ side: "own", attack: true, item: uuid, add: { success: 1, advantage: 1 }, use: "once" }] }, life: { encounter: true }, sustain: false }));
    return { marks, gives };
  };
  const used = (answer) => ({ guard: answer.picked.filter((entry) => entry.group === "guard").length, danger: answer.picked.filter((entry) => entry.group === "danger").length, strength: answer.strength });
  const say2 = (list) => list.map((entry) => `${entry.name} ${entry.rank}`);
  /** The weapons and tools of this card that are still there. */
  const items = () => own.filter((entry) => entry.key === "conjure").flatMap((entry) => (entry.marks ?? []).map((mark) => {
    const effect = fromUuidSync(mark.uuid, { strict: false })?.effects?.find?.((candidate) => flagsOf(candidate).tool === mark.key);
    return flagsOf(effect).forceItem?.uuid ? fromUuidSync(flagsOf(effect).forceItem.uuid, { strict: false }) : null;
  })).filter((item) => item && (strength || (item.type === "weapon" && (left.guard || left.danger || empowered)) || (imbued && item.actor && another(item.actor))));
  const there = made ? items() : [];
  return [
    made < total && act("conjure", "wand-magic-sparkles", async () => {
      const holder = targetsOf(ctx.actor).length === 1 ? targetOf(targetsOf(ctx.actor)[0].actor, targetsOf(ctx.actor)[0]) : targetOf(ctx.actor);
      const perfect = ctx.has("Perfected Form") && skillKeyOf(ctx.actor, "Lightsaber");
      const skills = [["Melee", "Melee"], ["Brawl", "Brawl"], ...(perfect ? [["Lightsaber", "Lightsaber"]] : [])];
      const mercy = ctx.has("Mercy / Cruelty") && onlyLight(ctx);
      const cruelty = ctx.has("Mercy / Cruelty") && onlyDark(ctx);
      const answer = await askConjured({
        title: ctx.power.name,
        hint: t("Ask.Conjure", { name: holder.name }),
        left,
        strength,
        extra: `<div class="form-group"><label>${t("Field.Name")}</label><input type="text" name="name" value="${foundry.utils.escapeHTML(t("Conjured.Name"))}" /></div>
          <div class="form-group"><label>${t("Field.Kind")}</label><select name="kind">${skills.map(([value, label]) => `<option value="${value}">${foundry.utils.escapeHTML(t("Conjured.Weapon", { skill: label }))}</option>`).join("")}<option value="tool">${t("Conjured.Tool")}</option></select></div>`,
        boxes: mercy ? `<label class="ffg-talent-choice" style="display:flex;gap:0.4em;align-items:center;"><input type="checkbox" name="mercy" /> ${foundry.utils.escapeHTML(t("Ask.Mercy"))}</label>` : "",
      });
      if (!answer) return null;
      const { picked } = answer;
      const flags = { starwarsffg: { forceItem: true, conjuredBy: ctx.actor.uuid } };
      const name = answer.form.name.trim() || t("Conjured.Name");
      const encumbrance = 1 + answer.strength;
      let data;
      if (answer.form.kind === "tool") {
        data = { name, type: "gear", img: ctx.power.img, system: { description: `<p>${t("Conjured.Text", { name: ctx.actor.name })}</p>`, encumbrance: { value: encumbrance, adjusted: encumbrance }, quantity: { value: 1 }, equippable: { carried: true, equipped: true } }, flags };
      } else {
        const { default: ImprovisedWeapons } = await import("./improvised-weapons.js");
        const skill = answer.form.kind;
        const damage = 3 + 3 * answer.strength + (answer.mercy ? 5 : 0);
        const crit = Math.max(1, 3 - (cruelty ? 1 : 0));
        const itemmodifier = [];
        for (const entry of [{ name: "Cortosis" }, ...picked, ...(answer.mercy ? [{ name: "Stun Damage" }] : [])]) itemmodifier.push(await ImprovisedWeapons._qualityEntry(entry.name, entry.rank ?? null));
        data = {
          name,
          type: "weapon",
          img: ctx.power.img,
          system: {
            description: `<p>${t("Conjured.Text", { name: ctx.actor.name })}</p>`,
            skill: { value: skillKeyOf(holder.actor, skill) ?? skill, useBrawn: true },
            characteristic: { value: "Brawn" },
            damage: { value: damage, adjusted: damage },
            crit: { value: crit, adjusted: crit },
            range: { value: "Engaged", adjusted: "Engaged" },
            encumbrance: { value: encumbrance, adjusted: encumbrance },
            price: { value: 0, adjusted: 0 },
            rarity: { value: 0, adjusted: 0, isrestricted: false },
            hardpoints: { value: 0, adjusted: 0 },
            quantity: { value: 1 },
            special: { value: "" },
            status: "None",
            equippable: { carried: true, equipped: true },
            itemmodifier,
            itemattachment: [],
          },
          flags,
        };
      }
      const uuid = await asGM("createItem", { actorUuid: holder.actor.uuid, data }, holder.actor.isOwner);
      if (!uuid) throw new Error(t("Errors.Failed"));
      const id = foundry.utils.randomID(6).toLowerCase();
      const first = await once(holder, uuid, name, id, data.type === "weapon");
      const marks = [await put(ctx, holder, { key: `conjure-${id}`, name: t("Mark.conjured", { name }), changes: first.gives.imbued ? [add("system.stats.forcePool.max", 1)] : [], flags: { forceItem: { uuid } } })];
      marks.push(...first.marks);
      return { line: say("conjure", { name, holder: holder.name, list: data.type === "weapon" ? ["Cortosis", ...say2(picked)].join(", ") : t("Conjured.Tool") }), targets: [holder], marks, spent: { ...used(answer), ...first.gives } };
    }, { again: true, data: { made: made + 1, total } }),
    // upgrades activated after the weapon was made
    there.length && act("imbueWeapon", "hammer", async () => {
      const [only] = there;
      const chosenItem = there.length > 1 ? (await askForm(ctx.power.name, "", [{ name: "item", label: t("Field.Item"), options: there.map((item) => ({ value: item.uuid, label: `${item.name} (${item.actor?.name ?? ""})` })), value: only.uuid }]))?.item : only.uuid;
      const item = there.find((candidate) => candidate.uuid === chosenItem);
      if (!item) return null;
      const weapon = item.type === "weapon";
      const had = (item.system?.itemmodifier ?? []).map((entry) => String(entry.name));
      const more = strength || (weapon && (left.guard || left.danger));
      const answer = more ? await askConjured({ title: ctx.power.name, hint: t("Ask.ConjureMore", { item: item.name }), left: weapon ? left : { guard: 0, danger: 0 }, had, strength }) : { picked: [], strength: 0 };
      if (!answer) return null;
      const id = foundry.utils.randomID(6).toLowerCase();
      const first = await once(targetOf(item.actor), item.uuid, item.name, id, weapon);
      if (first.gives.imbued) first.marks.push(await put(ctx, targetOf(item.actor), { key: `conjure-rating-${id}`, name: `Imbued Implement: ${item.name}`, changes: [add("system.stats.forcePool.max", 1)], flags: { forceWith: item.uuid }, life: {}, sustain: false }));
      if (!(answer.picked.length || answer.strength || first.marks.length)) return null;
      const { default: ImprovisedWeapons } = await import("./improvised-weapons.js");
      const qualities = [];
      for (const entry of answer.picked) qualities.push(await ImprovisedWeapons._qualityEntry(entry.name, entry.rank));
      if (!(await asGM("imbueItem", { itemUuid: item.uuid, qualities, damage: weapon ? 3 * answer.strength : 0, encumbrance: answer.strength }, item.isOwner))) throw new Error(t("Errors.Gone"));
      return { line: say("imbueWeapon", { name: item.name, list: [...say2(answer.picked), ...(answer.strength ? [t("Bit.strength", { count: answer.strength })] : []), ...(first.gives.empowered ? ["Empowered Implement"] : []), ...(first.gives.imbued ? ["Imbued Implement"] : [])].join(", ") }), marks: first.marks, spent: { ...used(answer), ...first.gives } };
    }, { again: true }),
  ];
}

function ebbFlow(ctx) {
  const ebb = ctx.mode("Ebb") > 0;
  const flow = !ebb && ctx.mode("Flow") > 0;
  if (!ebb && !flow) return [];
  const life = { rounds: 1 };
  const label = ebb ? "Ebb" : "Flow";
  const band = ctx.count("Range") ? BANDS[Math.min(4, ctx.count("Range") * (ctx.has("Range (Improved)") ? 2 : 1))] : "engaged";
  const strong = half(ctx, "Strength", label) > 0;
  const symbols = ebb ? { failure: 1, ...(strong ? { threat: 1 } : {}) } : { success: 1, ...(strong ? { advantage: 1 } : {}) };
  const conduit = ctx.has("True Conduit") && (ebb ? onlyDark(ctx) && "despair" : onlyLight(ctx) && "triumph");
  return [
    act(ebb ? "ebb" : "flow", ebb ? "arrow-trend-down" : "arrow-trend-up", async () => {
      const target = targetOf(ctx.actor);
      const attuned = ctx.has("Attunement") ? { forceCheck: ebb ? { dark: 1, pool: "dark" } : { light: 1, pool: "light" } } : {};
      return {
        line: say(ebb ? "ebb" : "flow", { name: ctx.actor.name }),
        targets: [target],
        marks: [await put(ctx, target, { key: "ebbflow", name: t(`Mark.${ebb ? "ebb" : "flow"}`), flags: { forceDestiny: { add: symbols, double: ctx.count("Strength (Improved)") > 0, conduit: conduit || null }, ...attuned }, life })],
      };
    }),
    ctx.has("Erode/Expand") && act(ebb ? "erode" : "expand", "circle-nodes", async () => {
      const targets = await pick(ctx, { max: Infinity, band, side: ebb ? "enemy" : "ally", area: true });
      if (!targets) return null;
      return { line: say(ebb ? "setback" : "boost", { names: namesOf(targets), count: 1 }), targets, marks: await putAll(ctx, targets, (target) => ({ key: "ebbflow-dice", name: t(`Mark.${ebb ? "erode" : "expand"}`), changes: skillChanges(target.actor, ebb ? "setback" : "boost", 1), life })) };
    }),
    ebb && ctx.has("Wax/Wane") && act("wane", "hourglass-end", async () => {
      const targets = await pick(ctx, { max: Infinity, band, side: "enemy", area: true });
      if (!targets) return null;
      return { line: say("strainPerAction", { names: namesOf(targets), count: 1 }), targets, marks: await putAll(ctx, targets, { key: "ebbflow-wane", name: t("Mark.strainPerAction", { count: 1 }), flags: { strainPerAction: 1 }, life }) };
    }),
    flow && ctx.has("Wax/Wane") && act("wax", "hourglass-start", async () => {
      const targets = await pick(ctx, { max: Infinity, band, side: "ally", area: true });
      if (!targets) return null;
      return { line: say("wax", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "ebbflow-wax", name: t("Mark.wax"), flags: { cheapManeuver: 1 }, life }) };
    }),
  ];
}

function endure(ctx) {
  const severity = 1 + (ctx.has("Strength (Supreme)") ? 3 : ctx.has("Strength (Improved)") ? 2 : ctx.has("Strength") ? 1 : 0);
  const holds = ctx.list.filter((record) => record.tool && !/exhaustion|elements/i.test(record.name) && holdOf(ctx, record) && !flagsOf(holdOf(ctx, record)).forceChosen);
  return [
    holds.length && act("ignoreCrit", "shield-heart", async () => {
      const record = holds[0];
      const crits = await pickCrits(ctx.actor, ctx.has("Mastery") ? 5 : severity, Math.clamp(nat(record.dice), 1, Math.max(1, ctx.char("Brawn"))), ctx.power.name, (item) => !item.flags?.starwarsffg?.critSuppressed);
      if (!crits) return null;
      await ctx.actor.updateEmbeddedDocuments("Item", crits.map((item) => ({ _id: item.id, "flags.starwarsffg.critSuppressed": true, "flags.starwarsffg.forceIgnored": true })));
      await chosen(ctx, record, { forceCrits: crits.map((item) => item.id) });
      return { line: say("ignoreCrit", { name: ctx.actor.name, names: crits.map((item) => item.name).join(", ") }) };
    }, { again: true, anyway: true }),
    ctx.count("Overcome Weakness") && act("overcomeWeakness", "person-rays", async () => {
      const names = await endStatuses(targetOf(ctx.actor), ctx.count("Overcome Weakness"), ctx.power.name);
      return names?.length ? { line: say("statusEnded", { name: ctx.actor.name, names: names.join(", ") }) } : null;
    }),
    ctx.check?.id === "overcomeInjury" && ctx.count("Overcome Injury") && act("overcomeInjury", "heart-pulse", async () => {
      const crits = await pickCrits(ctx.actor, Math.max(1, nat(ctx.check.difficulty)), 1, ctx.power.name);
      if (!crits) return null;
      await applyToTargetActor(ctx.actor, { type: "heal-crit", itemIds: crits.map((item) => item.id), undone: true });
      return { line: say("overcomeInjury", { name: ctx.actor.name, names: crits.map((item) => item.name).join(", ") }) };
    }),
  ];
}

function enhance(ctx) {
  return [
    ctx.basics.length && ctx.has("Combat Momentum") && act("momentum", "person-falling-burst", async () => {
      const targets = await pick(ctx, { max: 1, band: ctx.count("Range") ? "medium" : "short" });
      if (!targets) return null;
      const [target] = targets;
      const mark = await put(ctx, targetOf(ctx.actor), { key: "momentum", name: t("Mark.momentum", { name: target.name }), flags: { forceSituation: [{ side: "own", attack: true, melee: true, vs: target.actor.uuid, add: { defence: 99 }, use: "once" }] }, life: { thisRound: true }, sustain: false });
      return { line: say("momentum", { name: ctx.actor.name, target: target.name }), targets, marks: [mark] };
    }),
  ];
}

function farsight(ctx) {
  const wide = ctx.count("Absolute Sight") > 0;
  return [
    (ctx.basics.length || wide) && act("farsight", "eye", async () => {
      const target = targetOf(ctx.actor);
      const situation = [{ side: "own", attack: true, sees: true, add: {} }, { side: "own", skills: ["perception", "vigilance"], sees: true, add: {} }];
      if (wide) situation.push({ side: "against", skills: ["stealth", "skulduggery"], add: { setback: 2 } });
      return { line: say(wide ? "farsightWide" : "farsight", { name: ctx.actor.name }), targets: [target], marks: [await put(ctx, target, { key: "farsight", name: t("Mark.farsight"), changes: wide ? skillChanges(ctx.actor, "boost", 2, ["vigilance"]) : [], flags: { forceSituation: situation }, life: { rounds: 1 } })] };
    }),
    ctx.count("Discerning Sight") && act("discern", "magnifying-glass", async () => {
      const count = ctx.count("Discerning Sight");
      return { line: say("discern", { name: ctx.actor.name, count }), marks: [await put(ctx, targetOf(ctx.actor), { key: "discern", name: t("Mark.discern"), flags: { forceOption: { label: t("Dialog.Discern", { count }), consume: true, add: {}, less: count } }, life: { rounds: 1 }, sustain: false })] };
    }),
  ];
}

function foresee(ctx) {
  const max = 1 + (ctx.count("Magnitude") ? ctx.count("Magnitude") + (ctx.has("Magnitude (Improved)") ? ctx.fr - 1 : 0) : 0);
  const band = ctx.count("Range") ? BANDS[Math.min(4, ctx.count("Range") * (ctx.has("Range (Improved)") ? 2 : 1))] : "engaged";
  const fighters = () => pick(ctx, { max, band, side: "ally", self: true });
  const successes = ctx.count("Strife Foreseen");
  return [
    ctx.initiative && successes && act("initiative", "forward-fast", async () => {
      const targets = await fighters();
      if (!targets) return null;
      return raiseInitiative(targets, successes);
    }),
    ctx.points && ctx.has("Protective Portent") && (ctx.initiative || activeInitiative()) && act("portent", "shield-halved", async () => {
      const targets = await fighters();
      if (!targets) return null;
      const room = (target, kind) => Math.clamp(4 - nat(target.actor.system?.stats?.defence?.[kind]), 0, 2);
      const marks = await putAll(ctx, targets, (target) => ({ key: "portent", name: t("Mark.portent"), changes: ["melee", "ranged"].filter((kind) => room(target, kind)).map((kind) => add(`system.stats.defence.${kind}`, room(target, kind))), flags: { forceFirstRound: true }, life: { encounter: true }, sustain: false }));
      return { line: say("portent", { names: namesOf(targets) }), targets, marks };
    }),
    !ctx.initiative && ctx.basics.length && ctx.has("Strength") && act("vision", "crystal-ball", async () => {
      const better = ctx.has("Strength (Improved)");
      return { line: say("vision", { name: ctx.actor.name }), marks: [await put(ctx, targetOf(ctx.actor), { key: "vision", name: t("Mark.vision"), flags: { forceOption: { label: t(better ? "Dialog.VisionBetter" : "Dialog.Vision"), strain: 2, add: { success: 1, ...(better ? { advantage: 1 } : {}) } } }, life: { session: true }, sustain: false })] };
    }, { icon: "fa-solid fa-eye-low-vision" }),
    ctx.check?.id === "portent" && ctx.count("Mastery") && act("portentCheck", "hourglass-half", async () => {
      const targets = await pick(ctx, { max: 1, self: true });
      if (!targets) return null;
      const answer = await askForm(ctx.power.name, "", [{ name: "symbol", label: t("Field.Symbol"), options: [{ value: "triumph", label: t("Dialog.Triumph") }, { value: "despair", label: t("Dialog.Despair") }], value: "triumph" }]);
      if (!answer) return null;
      const symbol = answer.symbol === "despair" ? "despair" : "triumph";
      const marks = await putAll(ctx, targets, { key: "foreseen", name: t("Mark.foreseen"), flags: { forceSituation: [{ side: "own", add: { [symbol]: 1 }, use: "once" }] }, life: { encounter: true }, sustain: false });
      return { line: say(symbol === "despair" ? "foreseenDespair" : "foreseenTriumph", { names: namesOf(targets) }), targets, marks };
    }),
  ];
}

const activeInitiative = () => Boolean(game.combat?.combatants?.size && !(game.combat.round > 1));

async function raiseInitiative(targets, count) {
  const names = [];
  for (const target of targets) {
    const combatant = game.combat?.combatants?.find((entry) => (target.token ? entry.tokenId === target.token.document.id : entry.actorId === target.actor.id) && entry.initiative !== null);
    if (combatant && (await asGM("initiative", { combatantId: combatant.id, amount: count }))) names.push(target.name);
  }
  if (!names.length) return ui.notifications.warn(t("Errors.NoInitiative")) && null;
  return { line: say(count > 0 ? "initiative" : "initiativeLess", { names: names.join(", "), count: Math.abs(count) }), targets };
}

function healHarm(ctx) {
  const healing = ctx.mode("Heal") > 0;
  const harming = ctx.mode("Harm") > 0;
  const base = ctx.char("Intellect") + (ctx.count("Strength") ? Math.max(ctx.fr, rankOf(ctx.actor, "Medicine")) : 0);
  const max = ctx.count("Magnitude (Improved)") ? Infinity : 1 + ctx.count("Magnitude");
  const band = ctx.count("Range") ? BANDS[Math.min(4, ctx.count("Range") * (ctx.has("Range (Improved)") ? 2 : 1))] : "engaged";
  /** A Heal counts as a stimpack. */
  const stimpack = async (target) => {
    if (target.actor.system?.stats?.medical === undefined) return;
    if (nat(target.actor.system.stats.medical.uses) >= 5) ui.notifications.warn(t("Errors.Stimpacks", { name: target.name }));
    await applyToTargetActor(target.actor, { type: "damage", path: "system.stats.medical.uses", delta: 1 });
  };
  const healed = async (ctx2, target, amount) => {
    const before = nat(target.actor.system?.stats?.wounds?.value);
    const real = Math.min(before, amount);
    if (real) await applyToTargetActor(target.actor, { type: "damage", path: "system.stats.wounds.value", delta: -real, floor: true });
    await stimpack(target);
    return real;
  };
  const wounded = nat(ctx.applied.find((entry) => entry.key === "harm")?.line.match(/\((\d+)\)/)?.[1]) || base;
  return [
    healing && act("heal", "hand-holding-medical", async () => {
      const targets = await pick(ctx, { max, band, side: "ally", self: true, area: max > 1 && "self", filter: isLiving, foes: true });
      if (!targets) return null;
      const parts = [];
      for (const target of targets) {
        const real = await healed(ctx, target, base);
        const bits = [t("Bit.wounds", { count: real })];
        if (ctx.has("Sympathy / Spite") && onlyLight(ctx) && real) {
          const [strain] = await harm([target], "strain", -real);
          if (strain) bits.push(t("Bit.strain", { count: strain.match(/\((\d+)\)$/)[1] }));
        }
        // "suffers 1 strain for each [DA] spent": healing another with the dark side
        if (ctx.dark && target.actor.uuid !== ctx.actor.uuid) {
          await harm([target], "strain", ctx.dark);
          bits.push(t("Bit.suffers", { count: ctx.dark }));
        }
        parts.push(`${target.name}: ${bits.join(", ")}`);
      }
      return { line: say("heal", { list: parts.join("; ") }), targets };
    }, { data: { count: base } }),
    harming && act("harm", "hand-holding-droplet", async () => {
      const targets = await pick(ctx, { max, band, side: "enemy", area: max > 1, filter: isLiving });
      if (!targets) return null;
      const hurt = await harm(targets, "wounds", base);
      let line = say("harm", { list: hurt.join(", ") });
      if (ctx.has("Sympathy / Spite") && ctx.dark) {
        const own = await harm([targetOf(ctx.actor)], "strain", -base * targets.length);
        if (own.length) line += ` ${say("strainHealed", { names: own.join(", ") })}`;
      }
      return { line, targets };
    }, { data: { count: base } }),
    healing && ctx.count("Convalesce / Consume") && act("convalesce", "sun", async () => {
      const targets = await pick(ctx, { max: 1, band, self: true });
      if (!targets) return null;
      const names = await endStatuses(targets[0], half(ctx, "Convalesce / Consume", "Heal") || 1, ctx.power.name);
      return names?.length ? { line: say("statusEnded", { name: targets[0].name, names: names.join(", ") }), targets } : null;
    }, { again: ctx.count("Convalesce / Consume") > 1 }),
    harming && ctx.count("Convalesce / Consume") && act("consume", "droplet", async () => {
      // never whoever was harmed for it, and somebody new each time
      const out = new Set([...ctx.applied.filter((entry) => entry.itemId === ctx.power.id && ["harm", "consume"].includes(entry.key)).flatMap((entry) => entry.to ?? [])]);
      const targets = await pick(ctx, { max: 1, side: "ally", self: true, area: "self", filter: (actor) => isLiving(actor) && !out.has(actor.uuid), hint: t("Ask.Healed"), foes: true });
      if (!targets) return null;
      const real = await healed(ctx, targets[0], wounded);
      await gainConflict(targets[0].actor, 1);
      return { line: say("consume", { name: targets[0].name, count: real }), targets };
    }, { again: ctx.count("Convalesce / Consume") > 1 }),
    healing && ctx.check?.id === "mend" && act("mend", "briefcase-medical", async () => {
      const targets = await pick(ctx, { max: 1, band, self: true });
      if (!targets) return null;
      const crits = await pickCrits(targets[0].actor, nat(ctx.check.difficulty), 1, ctx.power.name);
      if (!crits) return null;
      await applyToTargetActor(targets[0].actor, { type: "heal-crit", itemIds: crits.map((item) => item.id) });
      return { line: say("mend", { name: targets[0].name, names: crits.map((item) => item.name).join(", ") }), targets };
    }),
    harming && ctx.check?.id === "mutilate" && act("crit", "skull", async () => {
      const targets = await pick(ctx, { max: 1, band });
      if (!targets) return null;
      const bonus = 10 * Math.max(0, Math.floor(ctx.adv / 2));
      await rollCrit(ctx, targets[0], bonus);
      return { line: say("crit", { names: namesOf(targets), bonus }), targets };
    }, { data: { bonus: 10 * Math.max(0, Math.floor(ctx.adv / 2)) } }),
    healing && ctx.has("Mastery") && act("vitality", "heart-circle-plus", async () => {
      // "each target that healed wounds"
      const uuids = ctx.applied.filter((entry) => entry.itemId === ctx.power.id && entry.key === "heal").flatMap((entry) => entry.to ?? []);
      const own = (await Promise.all(uuids.map((uuid) => fromUuid(uuid)))).filter(Boolean).map((actor) => targetOf(actor));
      const targets = own.length ? own : await pick(ctx, { max, band, self: true, filter: isLiving });
      if (!targets) return null;
      return { line: say("vitality", { names: namesOf(targets), count: ctx.fr }), targets, marks: await putAll(ctx, targets, { key: "vitality", name: t("Mark.vitality"), changes: [add("system.stats.wounds.max", ctx.fr)], life: { encounter: true }, sustain: false }) };
    }),
    harming && ctx.has("Mastery") && act("drain", "bolt", async () => {
      const [victim] = targetsOf(ctx.actor);
      const count = Math.max(1, forceMax(victim?.actor));
      const answer = await askForm(ctx.power.name, t("Ask.Drain"), [{ name: "count", label: t("Field.Rating"), min: 1, max: 12, value: count }]);
      if (!answer) return null;
      const gain = Math.max(1, nat(answer.count));
      await gainConflict(ctx.actor, 5);
      return { line: say("rating", { name: ctx.actor.name, count: gain }), marks: [await put(ctx, targetOf(ctx.actor), { key: "drain", name: t("Mark.rating", { count: gain }), changes: [add("system.stats.forcePool.max", gain)], sustain: false })] };
    }),
  ];
}

function imbueExhaust(ctx) {
  const imbue = ctx.basics.some((record) => /^[/\s]*imbue\b/i.test(record.text ?? "") || norm(record.label) === "imbue");
  const exhaust = ctx.basics.some((record) => /^[/\s]*exhaust\b/i.test(record.text ?? "") || norm(record.label) === "exhaust");
  const both = ctx.count("Transference") > 0;
  const max = 1 + ctx.count("Magnitude");
  const band = ctx.count("Range") ? BANDS[Math.min(4, ctx.count("Range") * (ctx.has("Range (Improved)") ? 2 : 1))] : "engaged";
  const amount = ctx.count("Strength") ? 2 : 1;
  const second = ctx.dark > 0;
  const run = (up, all) => async () => {
    const targets = await pick(ctx, { max: all ? 1 : max, band, side: up ? "ally" : "enemy", self: up });
    if (!targets) return null;
    const options = CHARACTERISTICS.map((name) => ({ value: name, label: game.i18n.localize(CONFIG.FFG.characteristics?.[name]?.label ?? name) }));
    const skilled = ctx.count("Prowess / Weakness") > 0;
    const answer = all
      ? {}
      : await askForm(ctx.power.name, namesOf(targets), [
          { name: "first", label: t("Field.Characteristic"), options, value: "Brawn" },
          ...(second ? [{ name: "second", label: t("Field.Second"), options, value: "Agility" }] : []),
          ...(skilled ? [{ name: "skill", label: t("Field.Skill"), options: [{ value: "", label: "-" }, ...skillOptions(ctx.actor)], value: "" }] : []),
        ]);
    if (!answer) return null;
    // "The skill must be linked to the characteristics improved by this power"
    const linked = answer.skill ? ctx.actor.system.skills[answer.skill]?.characteristic : null;
    if (linked && ![answer.first, answer.second].includes(linked)) return ui.notifications.warn(t("Errors.SkillLinked", { skill: skillName(ctx.actor, answer.skill) })) && null;
    await oncePerEncounter(ctx, up ? "imbue" : "exhaust", targets);
    // Transference: "the target(s) of Imbue and the user gain 1 conflict"
    if (up && both) for (const actor of new Set([ctx.actor, ...targets.map((target) => target.actor)])) await gainConflict(actor, 1);
    const marks = [];
    const parts = [];
    for (const [index, target] of targets.entries()) {
      const wanted = all ? CHARACTERISTICS.map((name) => [name, 1]) : [[answer.first, index ? 1 : amount], ...(second && answer.second !== answer.first ? [[answer.second, 1]] : [])];
      const changes = [];
      const bits = [];
      let over = false;
      for (const [name, step] of wanted) {
        const value = charOf(target.actor, name);
        const next = up ? Math.max(value, Math.min(6, value + step)) : Math.min(value, Math.max(1, value - step));
        if (up ? value + step > 6 : value - step < 1) over = true;
        if (next === value) continue;
        changes.push(add(`system.characteristics.${name}.value`, next - value));
        bits.push(`${options.find((option) => option.value === name).label} ${next > value ? "+" : ""}${next - value}`);
      }
      const key = answer.skill ? skillKeyOf(target.actor, answer.skill) : null;
      if (key) {
        const theirs = rankOf(target.actor, key);
        const delta = up ? Math.max(0, rankOf(ctx.actor, answer.skill) - theirs) : Math.floor(theirs / 2) - theirs;
        if (delta) changes.push(add(`system.skills.${key}.rank`, delta));
        if (delta) bits.push(`${game.i18n.localize(target.actor.system.skills[key].label ?? key)} ${delta > 0 ? "+" : ""}${delta}`);
      }
      marks.push(await put(ctx, target, { key: up ? "imbue" : "exhaust", name: t(up ? "Mark.imbue" : "Mark.exhaust"), changes }));
      if (over && ctx.has("Strength (Improved)")) marks.push(await put(ctx, target, { key: "imbue-over", name: t(up ? "Mark.overTriumph" : "Mark.overDespair"), flags: { forceSituation: [{ side: "own", add: { [up ? "triumph" : "despair"]: 1 }, use: "once" }] }, life: { encounter: true }, sustain: false }));
      parts.push(`${target.name} (${bits.join(", ") || "-"})`);
    }
    let line = say(up ? "imbue" : "exhaust", { list: parts.join("; ") });
    if (second && !all) {
      await chargeStrain(ctx.actor, 2);
      if (up) await harm(targets.filter((target) => target.actor.uuid !== ctx.actor.uuid), "strain", 2);
      line += ` ${say(up ? "strainBoth" : "strainUser", { name: ctx.actor.name, count: 2 })}`;
    }
    return { line, targets, marks };
  };
  return [
    (imbue || both) && act("imbue", "arrow-up", run(true, false)),
    (exhaust || both) && act("exhaust", "arrow-down", run(false, false)),
    imbue && ctx.has("Mastery") && onlyLight(ctx) && act("imbueAll", "angles-up", run(true, true)),
    exhaust && ctx.has("Mastery") && onlyDark(ctx) && act("exhaustAll", "angles-down", run(false, true)),
    imbue && ctx.count("Guided / Bereft") && act("guided", "person-walking-arrow-right", async () => {
      const targets = await pick(ctx, { max: 1, band });
      if (!targets) return null;
      await harm(targets, "strain", 3);
      return { line: say("guided", { names: namesOf(targets) }), targets };
    }),
    exhaust && ctx.count("Guided / Bereft") && act("bereft", "hourglass-end", async () => {
      const targets = await pick(ctx, { max: 1, band });
      if (!targets) return null;
      return { line: say("strainPerAction", { names: namesOf(targets), count: 2 }), targets, marks: await putAll(ctx, targets, { key: "bereft", name: t("Mark.strainPerAction", { count: 2 }), flags: { strainPerAction: 2 } }) };
    }),
  ];
}

function influence(ctx) {
  const max = ctx.records("Magnitude").some((record) => record.points >= 3) || ctx.count("Magnitude (Improved)") ? Infinity : 1 + ctx.count("Magnitude") * ctx.fr;
  const band = ctx.count("Range") ? BANDS[Math.min(4, ctx.count("Range") * (ctx.has("Range (Improved)") ? 2 : 1))] : "engaged";
  const uses = ctx.count("Subdue / Uplift");
  const used = ctx.applied.filter((entry) => ["subdue", "uplift"].includes(entry.key)).length;
  const strain = (key, sign) => act(key, sign > 0 ? "face-tired" : "face-smile", async () => {
    const own = await affected(ctx, "mindTrick");
    const targets = own.length && sign > 0 ? own : await pick(ctx, { max, band, self: sign < 0 });
    if (!targets) return null;
    const done = await harm(targets, "strain", sign * ctx.fr);
    return { line: say(sign > 0 ? "strainSuffered" : "strainHealed", { names: done.join(", ") || "-" }), targets };
  }, { again: true, data: { count: ctx.fr } });
  const mind = (key, icon) => act(key, icon, async () => {
    const targets = await pick(ctx, { max: 1, band });
    if (!targets) return null;
    return { line: say(key, { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "mastered", name: t(`Mark.${key}`), life: { encounter: true }, sustain: false }) };
  });
  return [
    ctx.basics.length && act("mindTrick", "brain", async () => {
      const targets = await pick(ctx, { max, band });
      if (!targets) return null;
      const clouded = ctx.count("Clouded Mind");
      const marks = await putAll(ctx, targets, (target) => ({ key: "mind-trick", name: t("Mark.mindTrick"), changes: clouded ? skillChanges(target.actor, "failure", clouded) : [], life: { rounds: 1 } }));
      return { line: say(clouded ? "mindTrickClouded" : "mindTrick", { names: namesOf(targets), count: clouded }), targets, marks };
    }),
    used < uses && strain("subdue", 1),
    used < uses && strain("uplift", -1),
    ctx.count("Mastery") && onlyLight(ctx) && mind("pacify", "dove"),
    ctx.count("Mastery") && onlyDark(ctx) && mind("enrage", "fire"),
  ];
}

function insight(ctx) {
  const max = 1 + ctx.records("Magnitude").length + ctx.count("Magnitude (Improved)") * ctx.fr;
  const band = ctx.band("short");
  const wide = ctx.records("Strength").filter((record) => record.option === 1).length;
  const rounds = 1 + ctx.count("Duration");
  const fast = ctx.count("Empowered Initiative");
  const strong = ctx.records("Strength").filter((record) => record.option === 0).length;
  const dice = 2 + wide;
  return [
    ctx.basics.length && !ctx.initiative && act("insight", "lightbulb", async () => {
      const targets = await pick(ctx, { max, band });
      if (!targets) return null;
      const situation = [
        ...(ctx.has("On The Back Foot") ? [{ side: "own", vs: ctx.actor.uuid, add: { setback: dice } }] : []),
        ...(ctx.has("A Step Ahead") ? [{ side: "against", by: ctx.actor.uuid, add: { boost: dice } }] : []),
      ];
      return { line: say(situation.length ? "insightDice" : "insight", { names: namesOf(targets), name: ctx.actor.name, count: dice }), targets, marks: await putAll(ctx, targets, { key: "insight", name: t("Mark.insight", { name: ctx.actor.name }), flags: situation.length ? { forceSituation: situation } : {}, life: { rounds } }) };
    }),
    (fast || strong) && act("firstRound", "forward-fast", async () => {
      let success = fast >= 2 ? 1 : 0;
      let advantage = fast >= 2 ? 1 : 0;
      if (fast === 1) {
        const answer = await askForm(ctx.power.name, "", [{ name: "symbol", label: t("Field.Symbol"), options: [{ value: "success", label: t("Dialog.Success") }, { value: "advantage", label: t("Dialog.Advantage") }], value: "success" }]);
        if (!answer) return null;
        if (answer.symbol === "advantage") advantage = 1;
        else success = 1;
      }
      success += strong;
      advantage += strong;
      let targets = [targetOf(ctx.actor)];
      if (ctx.has("Shared Initiative") && targetsOf(ctx.actor).length) {
        const allies = await pick(ctx, { max: 1 + ctx.count("Magnitude") + ctx.count("Magnitude (Improved)") * ctx.fr, band, side: "ally" });
        if (!allies) return null;
        targets = targets.concat(allies);
      }
      return { line: say("firstRound", { names: namesOf(targets), dice: symbols({ success, advantage }) }), targets, marks: await putAll(ctx, targets, (target) => ({ key: "first-round", name: t("Mark.firstRound"), changes: onSkills({ success, advantage })(target), flags: { forceFirstRound: true }, life: { encounter: true }, sustain: false })) };
    }),
    ctx.points && ctx.has("Seize the Moment") && (ctx.initiative || activeInitiative()) && act("seize", "bolt", async () => {
      const own = tokenOf(ctx.actor);
      if (!own) return null;
      const side = ctx.dark ? "enemy" : "ally";
      const targets = (game.combat?.combatants ?? []).filter((entry) => entry.token?.object && entry.initiative !== null && tokensNear(own, { side, band: "extreme" }).includes(entry.token.object)).map((entry) => targetOf(entry.actor, entry.token.object));
      if (!targets.length) return ui.notifications.warn(t("Errors.NoInitiative")) && null;
      return raiseInitiative(targets, 1);
    }, { hint: t(ctx.dark ? "Hint.SeizeDark" : "Hint.SeizeLight") }),
    ctx.count("Mastery") && act("nextAction", "chess-knight", async () => {
      const targets = await pick(ctx, { max: 1, band });
      if (!targets) return null;
      const answer = await askForm(ctx.power.name, "", [{ name: "symbol", label: t("Field.Symbol"), options: [{ value: "failure", label: t("Dialog.Failure") }, { value: "success", label: t("Dialog.Success") }], value: "failure" }]);
      if (!answer) return null;
      const field = answer.symbol === "success" ? "success" : "failure";
      return { line: say(`next${field === "success" ? "Success" : "Failure"}`, { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, (target) => ({ key: "next-action", name: t("Mark.nextAction"), changes: skillChanges(target.actor, field, 1), life: { untilNextTurnStart: true, turnOf: ctx.actor.uuid }, sustain: false })) };
    }),
  ];
}

function manipulate(ctx) {
  const machine = (actor) => isVehicle(actor) || isDroid(actor) || actor.items.some((item) => /engineered redundanc/i.test(item.name));
  const intellect = ctx.char("Intellect");
  const each = ctx.count("Strength") ? (ctx.has("Strength (Improved)") ? intellect : Math.ceil(intellect / 2)) : 1;
  const band = ctx.count("Range") ? BANDS[Math.min(4, ctx.count("Range") * (ctx.has("Range (Improved)") ? 2 : 1))] : "engaged";
  // "Additionally, increase the maximum range of System Reinforcement and Reinforce / Ruin"
  const reach = ctx.has("Range (Improved)") ? "medium" : ctx.has("Range") ? "short" : "engaged";
  const reinforce = openHolds(ctx, "Reinforce / Ruin")[0];
  const systems = openHolds(ctx, "Systems Reinforcement")[0];
  const rebuild = openHolds(ctx, "Reconstruct")[0];
  const repairs = ctx.mode("Repair");
  const damages = ctx.mode("Dismantle");
  const halt = (key, icon, statusId) => act(key, icon, async () => {
    const targets = await pick(ctx, { max: 1, band: ctx.band("engaged"), filter: machine });
    if (!targets) return null;
    return { line: say(key, { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, (target) => ({ statusId, life: { untilEndOfNextTurn: true, turnOf: target.actor.uuid }, sustain: false })) };
  });
  return [
    repairs && act("repair", "screwdriver-wrench", async () => {
      const targets = await pick(ctx, { max: 1, band, self: true, filter: machine });
      if (!targets) return null;
      const [target] = targets;
      let track = "strain";
      if (!isVehicle(target.actor)) {
        const answer = await askForm(ctx.power.name, target.name, [{ name: "track", label: t("Field.Track"), options: [{ value: "strain", label: t("Field.Strain") }, { value: "wounds", label: t("Field.Wounds") }], value: "strain" }]);
        if (!answer) return null;
        track = answer.track === "wounds" ? "wounds" : "strain";
      }
      const done = await harm(targets, track, -each * repairs);
      // wounds mended this way count as a repair patch
      if (track === "wounds" && done.length && target.actor.system?.stats?.medical !== undefined) await applyToTargetActor(target.actor, { type: "damage", path: "system.stats.medical.patchUses", delta: 1 });
      return { line: say(track === "wounds" ? "woundsHealed" : "strainHealed", { names: done.join(", ") || "-" }), targets };
    }, { data: { count: each * repairs } }),
    damages && act("dismantle", "burst", async () => {
      const targets = await pick(ctx, { max: 1, band, filter: machine });
      if (!targets) return null;
      return { line: say("strainSuffered", { names: (await harm(targets, "strain", each * damages)).join(", ") || "-" }), targets };
    }, { data: { count: each * damages } }),
    reinforce && act("reinforce", "shield", async () => {
      const targets = await pick(ctx, { max: 1, band: reach, self: true, filter: machine });
      if (!targets) return null;
      const answer = await askForm(t("Do.reinforce"), namesOf(targets), [{ name: "way", label: t("Field.Effect"), options: [{ value: "up", label: t("Field.Reinforce") }, { value: "down", label: t("Field.Ruin") }], value: "up" }]);
      if (!answer) return null;
      const sign = answer.way === "down" ? -1 : 1;
      const vehicle = isVehicle(targets[0].actor);
      const marks = [await put({ ...ctx, list: [] }, targets[0], { key: `reinforce-${reinforce.tool.slice(-6).toLowerCase()}`, name: t(sign > 0 ? "Mark.reinforced" : "Mark.ruined"), changes: [vehicle ? add("system.stats.armour.value", sign) : add("system.stats.soak.value", 2 * sign)], flags: { forceSustain: reinforce.tool }, life: {} })];
      await chosen(ctx, reinforce);
      return { line: say(sign > 0 ? "reinforce" : "ruin", { names: namesOf(targets), count: vehicle ? 1 : 2 }), targets, marks };
    }, { again: true, anyway: true }),
    systems && act("systems", "ship", async () => {
      const targets = await pick(ctx, { max: 1, band: reach, filter: isVehicle });
      if (!targets) return null;
      const answer = await askForm(t("Do.systems"), namesOf(targets), [{ name: "track", label: t("Field.Threshold"), options: [{ value: "hullTrauma", label: t("Field.Hull") }, { value: "systemStrain", label: t("Field.System") }], value: "hullTrauma" }]);
      if (!answer) return null;
      const track = answer.track === "systemStrain" ? "systemStrain" : "hullTrauma";
      const count = 3 * nat(systems.dice);
      const marks = [await put({ ...ctx, list: [] }, targets[0], { key: `systems-${systems.tool.slice(-6).toLowerCase()}`, name: t("Mark.systems"), changes: [add(`system.stats.${track}.max`, count)], flags: { forceSustain: systems.tool }, life: {} })];
      await chosen(ctx, systems);
      return { line: say(track === "hullTrauma" ? "systemsHull" : "systemsStrain", { names: namesOf(targets), count }), targets, marks };
    }, { again: true, anyway: true }),
    rebuild && act("reconstruct", "hammer", async () => {
      const [own] = targetsOf(ctx.actor);
      const holder = own?.actor?.isOwner ? own.actor : ctx.actor;
      const items = holder.items.filter((item) => ItemDamage.damageable(item) && ItemDamage.step(item) !== "None");
      if (!items.length) return ui.notifications.warn(t("Errors.NoDamaged", { name: holder.name })) && null;
      const answer = await askForm(t("Do.reconstruct"), "", [{ name: "item", label: t("Field.Item"), options: items.map((item) => ({ value: item.id, label: `${item.name} (${ItemDamage.label(ItemDamage.step(item))})` })), value: items[0].id }]);
      const item = holder.items.get(answer?.item);
      if (!item) return null;
      await chosen(ctx, rebuild, { forceMended: { uuid: item.uuid, step: ItemDamage.step(item) } });
      await item.update(ItemDamage._update(item, "None"));
      return { line: say("reconstruct", { item: item.name }) };
    }, { again: true, anyway: true }),
    ctx.check?.id === "disable" && ctx.records("Disable Droid").some((record) => record.light + record.dark >= 2) && halt("stagger", "hand-fist", MARKER.staggered),
    ctx.check?.id === "disable" && ctx.records("Disable Droid").some((record) => record.light + record.dark >= 2) && halt("immobilize", "link", STATUS.immobilized),
    ctx.check?.id === "shutdown" && act("shutdown", "microchip", async () => {
      const targets = await pick(ctx, { max: 1, band });
      if (!targets) return null;
      const items = targets[0].actor.items.filter((item) => IonRules.isCybernetic(item) && item.system?.equippable?.equipped);
      if (!items.length) return ui.notifications.warn(t("Errors.NoCybernetic", { name: targets[0].name })) && null;
      const answer = await askForm(ctx.power.name, targets[0].name, [{ name: "item", label: t("Field.Cybernetic"), options: items.map((item) => ({ value: item.id, label: item.name })), value: items[0].id }]);
      const item = targets[0].actor.items.get(answer?.item);
      if (!item) return null;
      await IonRules.setDisabled(targets[0].actor, item, true);
      return { line: say("shutdown", { name: targets[0].name, item: item.name }), targets };
    }),
  ];
}

function misdirect(ctx) {
  const max = 1 + ctx.count("Magnitude") * ctx.char("Cunning");
  const band = ctx.band("short");
  const size = 1 + ctx.count("Strength") + (ctx.count("Strength") && ctx.has("Strength (Improved)") ? 1 : 0);
  const unreal = ctx.check?.id === "unreal";
  return [
    ctx.basics.length && !unreal && act("hide", "user-secret", async () => {
      const targets = await pick(ctx, { max: ctx.count("Magnitude (Improved)") ? Infinity : max, band, side: "enemy" });
      if (!targets) return null;
      const own = tokenOf(ctx.actor);
      const hidden = [targetOf(ctx.actor), ...(own ? tokensNear(own, { side: "any", band: "long" }).filter((token) => !targets.some((target) => target.token === token)).map((token) => targetOf(token.actor, token)) : [])];
      const answer = await askForm(ctx.power.name, t("Ask.Hidden", { size }), [{ name: "who", label: t("Field.Hidden"), options: [...hidden.map((target) => ({ value: target.actor.uuid, label: target.name })), { value: "", label: t("Field.Object") }], value: ctx.actor.uuid }]);
      if (!answer) return null;
      const who = hidden.find((target) => target.actor.uuid === answer.who);
      const mask = ctx.has("Mask of Deceit");
      // Blinded towards whoever is hidden: difficulty upgraded twice, for Perception and Vigilance three times
      const situation = who ? [{ side: "own", vs: who.actor.uuid, attack: true, add: { upgradeDifficulty: 2 } }, { side: "own", vs: who.actor.uuid, skills: ["perception", "vigilance"], add: { upgradeDifficulty: 3 } }] : [];
      const name = who?.name ?? t("Field.Object");
      return { line: say(mask ? "hideMask" : "hide", { names: namesOf(targets), name }), targets, marks: await putAll(ctx, targets, { key: "misdirect", name: t("Mark.hide", { name }), flags: situation.length ? { forceSituation: situation } : {}, life: { untilNextTurnStart: true, turnOf: ctx.actor.uuid } }) };
    }),
    unreal && ctx.points && act("unreal", "ghost", async () => {
      const targets = await pick(ctx, { max: ctx.count("Magnitude (Improved)") ? Infinity : max, band, side: "enemy" });
      if (!targets) return null;
      const hurt = ctx.dark ? await harm(targets, "strain", ctx.points) : [];
      return { line: say(hurt.length ? "unrealDark" : "unreal", { names: namesOf(targets), hurt: hurt.join(", "), size }), targets, marks: await putAll(ctx, targets, { key: "unreal", name: t("Mark.unreal"), life: { untilNextTurnStart: true, turnOf: ctx.actor.uuid } }) };
    }),
    ctx.has("Mastery") && ctx.has("Mask of Deceit") && ctx.basics.length && !unreal && act("maskTriumph", "masks-theater", async () => {
      const targets = await pick(ctx, { max: 1, self: true });
      if (!targets) return null;
      return { line: say("maskTriumph", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "mask", name: t("Mark.mask"), flags: { forceSituation: [{ side: "own", skills: SOCIAL, add: { triumph: 1 }, use: "once" }] }, life: { encounter: true }, sustain: false }) };
    }),
  ];
}

function move(ctx) {
  const thrown = ["object", "foe"].includes(ctx.check?.id);
  const plain = !ctx.combined && ctx.basics.length > 0 && ctx.has("Push / Propel");
  return [
    plain && attackAction(ctx, "object", "meteor"),
    plain && attackAction(ctx, "foe", "wind"),
    ctx.check?.id === "foe" && act("push", "wind", async () => {
      const targets = await pick(ctx, { max: 1 + ctx.count("Magnitude") + ctx.count("Magnitude (Improved)") * ctx.char("Willpower") });
      if (!targets) return null;
      return { line: say("push", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { statusId: STATUS.prone, life: {}, sustain: false }) };
    }),
    ctx.check?.id === "object" && ctx.has("Mastery") && onlyLight(ctx) && !ctx.check.strain && act("asStrain", "feather", async () => {
      await ForcePoints.request({ messageId: ctx.message.id, choice: { check: { strain: true } } });
      return null;
    }),
    thrown && ctx.has("Mastery") && onlyDark(ctx) && act("crit", "skull", async () => {
      const targets = await pick(ctx, { max: 1 });
      if (!targets) return null;
      const bonus = 10 * ctx.char("Willpower");
      await rollCrit(ctx, targets[0], bonus);
      return { line: say("crit", { names: namesOf(targets), bonus }), targets };
    }, { again: true, data: { bonus: 10 * ctx.char("Willpower") } }),
  ];
}

/** An attack made with pips that were rolled on their own. */
const attackAction = (ctx, id, icon) => act(id, icon, async () => {
  await ForceChecks.attack(ctx.actor, ctx.power, id, { list: ctx.list });
  return null;
}, { again: true });

function protectUnleash(ctx) {
  const willpower = ctx.char("Willpower");
  const guard = ctx.basics.some((record) => norm(record.label) !== "unleash") && ctx.check?.id !== "unleash";
  const strike = ctx.basics.some((record) => norm(record.label) === "unleash");
  const mastery = ctx.records("Mastery").find((record) => norm(record.label) !== "protect" && !record.choice);
  const successes = ctx.net;
  const count = (name) => half(ctx, name, "Protect");
  const amount = count("Strength (Improved)") ? 2 * willpower + successes : count("Strength") ? willpower + successes : willpower;
  const lasting = ctx.has("Duration") && onlyLight(ctx);
  const basic = ctx.entries[0]?.lines.join(" ") ?? "";
  const life = /protect:[^/]*beginning of (?:the )?user.{1,3}s next turn/i.test(basic) ? { untilNextTurnStart: true, turnOf: ctx.actor.uuid } : { encounter: true };
  const protectedOnes = () => affected(ctx, "protect");
  return [
    guard && act("protect", "shield-halved", async () => {
      const everyone = count("Magnitude (Supreme)") > 0;
      const band = ctx.count("Range") ? BANDS[Math.min(4, ctx.count("Range") * (ctx.has("Range (Improved)") ? 2 : 1))] : "engaged";
      const max = everyone ? Infinity : 1 + count("Magnitude");
      const targets = await pick(ctx, { max, band: everyone ? BANDS[Math.max(1, BANDS.indexOf(band))] : band, side: "ally", self: true, area: everyone ? "self" : false });
      if (!targets) return null;
      const deter = count("Deter / Delay") > 0;
      const protect = { amount, lasting, reflect: count("Mastery") > 0, ...(targets.length > 1 && !ctx.has("Magnitude (Improved)") && !lasting ? { group: foundry.utils.randomID(8) } : {}) };
      const marks = await putAll(ctx, targets, { key: "protect", name: t(deter ? "Mark.protectDeter" : "Mark.protect", { count: amount }), flags: { forceProtect: protect }, life, sustain: false });
      return { line: say(lasting ? "protectLasting" : "protect", { names: namesOf(targets), count: amount }), targets, marks };
    }, { data: { count: amount } }),
    guard && ctx.adv > 0 && ctx.has("Bolster / Burden") && act("bolster", "shield", async () => {
      const spent = await askCount(t("Do.bolster"), t("Ask.Advantage"), ctx.adv);
      const targets = spent ? await protectedOnes() : [];
      const chosenOnes = targets.length ? targets : spent ? await pick(ctx, { max: 1, self: true }) : null;
      if (!chosenOnes) return null;
      return { line: say("bolster", { names: namesOf(chosenOnes), count: spent }), targets: chosenOnes, marks: await putAll(ctx, chosenOnes, { key: "bolster", name: t("Mark.bolster", { count: spent }), changes: defenceChanges(spent), life, sustain: false }) };
    }),
    strike && !ctx.combined && attackAction(ctx, "unleash", "bolt"),
    mastery && ctx.check?.id === "unleash" && ["linked", "crit", "pierce"].map((value) => act(`mastery-${value}`, { linked: "link", crit: "crosshairs", pierce: "location-arrow" }[value], async () => {
      await ForcePoints.request({ messageId: ctx.message.id, choice: { id: mastery.id, value } });
      return null;
    }, { data: { count: willpower } })),
    ctx.check?.id === "unleash" && ctx.adv > 0 && ctx.has("Bolster / Burden") && act("burden", "weight-hanging", async () => {
      const spent = await askCount(t("Do.burden"), t("Ask.Advantage"), ctx.adv);
      const targets = spent ? await pick(ctx, { max: 1 + ctx.count("Magnitude") }) : null;
      if (!targets) return null;
      return { line: say("strainSuffered", { names: (await harm(targets, "strain", spent)).join(", ") || "-" }), targets };
    }),
  ].flat();
}

function psychometry(ctx) {
  const count = ctx.count("Strength");
  return [
    count && act("experience", "hands-holding", async () => {
      const better = ctx.has("Strength (Improved)");
      return { line: say("experience", { name: ctx.actor.name }), marks: [await put(ctx, targetOf(ctx.actor), { key: "experience", name: t("Mark.experience"), flags: { forceOption: { label: t(better ? "Dialog.ExperienceBetter" : "Dialog.Experience", { count }), consume: true, add: { success: count, ...(better ? { advantage: count } : {}) } } }, life: { session: true }, sustain: false })] };
    }),
    ctx.records("Mastery").some((record) => record.light + record.dark === 2) && act("borrow", "graduation-cap", async () => {
      const [other] = targetsOf(ctx.actor);
      const options = skillOptions(ctx.actor);
      const answer = await askForm(ctx.power.name, t("Ask.Borrow"), [{ name: "skill", label: t("Field.Skill"), options, value: options[0]?.value }, { name: "rank", label: t("Field.Ranks"), min: 0, max: 5, value: other ? Math.max(0, ...options.map((option) => rankOf(other.actor, option.value))) : 3 }]);
      if (!answer) return null;
      const own = rankOf(ctx.actor, answer.skill);
      const gain = own >= nat(answer.rank) ? 1 : nat(answer.rank) - own;
      const skill = options.find((option) => option.value === answer.skill)?.label ?? answer.skill;
      return { line: say("borrow", { name: ctx.actor.name, skill, count: own + gain }), marks: [await put(ctx, targetOf(ctx.actor), { key: "borrow", name: t("Mark.borrow", { skill }), changes: [add(`system.skills.${answer.skill}.rank`, gain)], life: { encounter: true }, sustain: false })] };
    }),
  ];
}

function seek(ctx) {
  const clears = ctx.basics.filter((record) => /remove \[SE\]/i.test(record.text ?? ""));
  const count = ctx.fr * (1 + ctx.count("Strength"));
  return [
    clears.length && act("clearShot", "crosshairs", async () => {
      const target = targetOf(ctx.actor);
      return { line: say("clearShot", { name: ctx.actor.name, count }), targets: [target], marks: [await put(ctx, target, { key: "seek", name: t("Mark.clearShot", { count }), flags: { forceSituation: [{ side: "own", attack: true, surplus: ctx.has("Strength (Improved)") && ctx.count("Strength") > 0, add: { forceClear: count } }] } })] };
    }, { data: { count } }),
    ctx.count("Mastery") && act("undoing", "bullseye", async () => {
      const targets = await pick(ctx, { max: 1 });
      if (!targets) return null;
      return { line: say("undoing", { name: ctx.actor.name, names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "undoing", name: t("Mark.undoing", { name: ctx.actor.name }), flags: { forceSituation: [{ side: "against", by: ctx.actor.uuid, attack: true, add: { triumph: 1 } }] } }) };
    }),
  ];
}

function sense(ctx) {
  return [
    ctx.count("Empathy") && act("empathy", "comments", async () => {
      const targets = await pick(ctx, { max: 1 });
      if (!targets) return null;
      return { line: say("empathy", { name: ctx.actor.name, names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "empathy", name: t("Mark.empathy", { name: ctx.actor.name }), flags: { forceSituation: [{ side: "against", by: ctx.actor.uuid, skills: SOCIAL, add: { lessDifficulty: ctx.count("Empathy") }, use: "once" }] }, life: { encounter: true }, sustain: false }) };
    }),
    ctx.check?.id === "read" && ctx.dark > 0 && act("mindPain", "brain", async () => {
      const targets = await pick(ctx, { max: 1 });
      if (!targets) return null;
      return { line: say("strainSuffered", { names: (await harm(targets, "strain", ctx.points)).join(", ") || "-" }), targets };
    }, { data: { count: ctx.points } }),
  ];
}

function suppress(ctx) {
  const failure = ctx.basics.length + ctx.count("Strength");
  const band = ctx.band("short");
  return [
    ctx.basics.length && ctx.check?.id !== "uncommit" && act("suppress", "volume-xmark", async () => {
      const targets = await pick(ctx, { max: Infinity, band, side: "ally", self: true, area: "self" });
      if (!targets) return null;
      const ranks = ctx.has("Constrain / Corrupt") ? rankOf(ctx.actor, "Discipline") : 0;
      const constrain = ForcePoints.isDarkSide(ctx.actor) ? 0 : ranks;
      const corrupt = ranks - constrain;
      const marks = await putAll(ctx, targets, { key: "suppress", name: t("Mark.suppress", { count: failure }), flags: { forceSuppress: { failure, aura: ctx.has("Nullification") ? band : null, constrain, corrupt } } });
      return { line: say("suppress", { names: namesOf(targets), count: failure }), targets, marks };
    }),
    ctx.check?.id === "uncommit" && ctx.count("Mastery") && act("uncommit", "ban", async () => {
      const targets = await pick(ctx, { max: 1, band: "short", filter: (actor) => forceMax(actor) > 0 });
      if (!targets) return null;
      const [target] = targets;
      const dice = await asGM("uncommit", { actorUuid: target.actor.uuid }, target.actor.isOwner);
      const marks = [];
      if (onlyLight(ctx)) marks.push(await put(ctx, target, { key: "cutoff", name: t("Mark.cutoff"), life: { untilEndOfNextTurn: true, turnOf: target.actor.uuid }, sustain: false }));
      if (onlyDark(ctx) && dice) marks.push(await put(ctx, targetOf(ctx.actor), { key: "taken", name: t("Mark.rating", { count: dice }), changes: [add("system.stats.forcePool.max", dice)], sustain: false }));
      return { line: say("uncommit", { name: target.name, count: dice }), targets, marks };
    }),
  ];
}

function valorHorrify(ctx) {
  const max = ctx.count("Magnitude (Improved)") ? Infinity : 1 + ctx.count("Magnitude");
  const band = ctx.band("short");
  const better = ctx.has("Strength (Improved)");
  return [
    ctx.mode("Valor") && act("valor", "hand-holding-heart", async () => {
      const targets = await pick(ctx, { max, band, side: "ally" });
      if (!targets) return null;
      const strong = half(ctx, "Strength", "Valor") > 0;
      const dice = { boost: strong && !better ? 0 : 1, ability: strong ? 1 : 0 };
      return { line: say("valor", { names: namesOf(targets), dice: symbols(dice) }), targets, marks: await putAll(ctx, targets, { key: "valor", name: t("Mark.valor", { name: ctx.actor.name }), flags: { forceSituation: [{ side: "own", add: dice }] }, life: { untilNextTurnStart: true, turnOf: ctx.actor.uuid } }) };
    }),
    ctx.mode("Valor") && onlyLight(ctx) && ctx.has("Mobilize / Paralyze") && act("mobilize", "person-running", async () => {
      const own = await affected(ctx, "valor");
      const targets = own.length ? own : await pick(ctx, { max, band, side: "ally" });
      if (!targets) return null;
      const ready = await askChoices({ title: ctx.power.name, hint: t("Ask.Mobilize"), choices: targets.map((target) => ({ value: target.actor.uuid, label: target.name, checked: true })) });
      const going = targets.filter((target) => ready?.values.includes(target.actor.uuid));
      if (!going.length) return null;
      await harm(going, "strain", 1);
      return { line: say("mobilize", { names: namesOf(going) }), targets: going };
    }),
    ctx.mode("Horrify") && act("horrify", "face-scream", async () => {
      const targets = await pick(ctx, { max, band, side: "enemy" });
      if (!targets) return null;
      const level = Math.min(5, 2 + half(ctx, "Strength", "Horrify") * (better ? 2 : 1));
      // Bane is laid on by the fear check itself, as on any other (fearAura)
      await asGM("fear", { actors: targets.map((target) => target.actor.uuid), options: { level, label: `${ctx.actor.name}: ${ctx.power.name}`, sourceUuid: ctx.actor.uuid } });
      return { line: say("horrify", { names: namesOf(targets), level: game.i18n.localize(`SWFFG.FearCheck.Level.${level}`) }), targets };
    }),
    ctx.mode("Horrify") && ctx.has("Solace / Sadism") && act("sadism", "face-grin-tears", async () => {
      const count = await askCount(ctx.power.name, t("Ask.Sadism"), 20, { initial: 1 });
      if (!count) return null;
      await gainConflict(ctx.actor, 1);
      return { line: say("strainHealed", { names: (await harm([targetOf(ctx.actor)], "strain", -count)).join(", ") || "-" }) };
    }, { again: true }),
  ];
}

const RULES = {
  alter,
  battlemeditation: battleMeditation,
  bind,
  burstofspeed: burstOfSpeed,
  commune,
  conjure,
  ebbflow: ebbFlow,
  endure,
  enhance,
  farsight,
  foresee,
  healharm: healHarm,
  imbueexhaust: imbueExhaust,
  influence,
  insight,
  manipulate,
  misdirect,
  move,
  protectunleash: protectUnleash,
  psychometry,
  seek,
  sense,
  suppress,
  valorhorrify: valorHorrify,
};

/* -------------------------------------------- */
/*  Committed dice that work by themselves      */
/* -------------------------------------------- */

/**
 * What an upgrade does while its dice are committed, laid on the marker that holds them.
 * @returns {{changes?: object[], flags?: object}}
 */
export function commitment(actor, item, name, { dice, label, text }) {
  if (!ForceEffects.enabled || !item) return {};
  const upgrade = norm(name);
  const has = (wanted) => ForcePowers.entries(item).some((entry) => norm(entry.name) === norm(wanted));
  switch (`${powerKind(item.name)}:${upgrade}`) {
    case "sense:threatsense": {
      const once = { attack: true, add: { upgradeDifficulty: has("Strength") ? 2 : 1 }, use: "round", uses: has("Duration") ? 2 : 1 };
      return { flags: { forceSituation: [{ side: "against", ...once }, ...(has("Protective Instincts") ? [{ side: "for", ...once }] : [])] } };
    }
    case "sense:senseopening":
      return { flags: { forceSituation: [{ side: "own", attack: true, add: { upgrade: has("Strength") ? 2 : 1 }, use: "round", uses: has("Duration") ? 2 : 1 }] } };
    case "seek:shatterpoint":
      return { flags: { forceSituation: [{ side: "own", attack: true, add: { pierce: charOf(actor, "Cunning") + rankOf(actor, "Perception") } }] } };
    case "misdirect:confoundingaura":
      return { flags: { forceSituation: [{ side: "against", attack: true, add: { threat: dice } }, { side: "against", skills: ["perception", "vigilance"], add: { threat: dice } }] } };
    case "move:floatingbulwark":
      return { changes: [add("system.stats.defence.ranged", dice)] };
    case "suppress:totalsuppression":
      return { flags: { forceCalm: dice } };
    case "healharm:duration": {
      const harming = norm(label) === "harm" || /^harm\b/i.test(text ?? "");
      return { flags: { forceTick: { wounds: harming ? dice : -dice, band: has("Range (Improved)") ? "medium" : has("Range") ? "short" : "engaged" } } };
    }
    default:
      return {};
  }
}

/** Upgrades that ask something right after their dice were committed on the sheet, by the key of the action to run. */
const AFTER_COMMIT = {
  endure: ["ignoreCrit"],
  manipulate: ["reinforce", "systems", "reconstruct"],
};

/** Dice were committed on the sheet: run what the upgrade asks for. */
export async function afterCommit(actor, item, record) {
  const kind = powerKind(item.name);
  if (!ForceEffects.enabled) return;
  if (kind === "healharm" && /^harm\b/i.test(record.text ?? "")) await gainConflict(actor, 1);
  const ctx = ForceEffects.context(null, actor, item, [record]);
  const action = ForceEffects.actions(ctx).find((candidate) => AFTER_COMMIT[kind]?.includes(candidate.key));
  if (action) await ForceEffects._run(ctx, action.key);
}

/**
 * Valor / Horrify's Buoy and Bane on any fear check, whoever caused it: allies in range upgrade the ability, foes the
 * difficulty, by half the bearer's Force Rating. The best of each counts.
 * @returns {{ability: number, difficulty: number, names: string[]}}
 */
export function fearAura(actor) {
  const best = { ability: 0, difficulty: 0, names: [] };
  const own = tokenOf(actor);
  if (!ForceEffects.enabled || !own) return best;
  for (const token of canvas?.tokens?.placeables ?? []) {
    if (!token.actor || token === own || forceMax(token.actor) < 1) continue;
    const item = ForcePowers.powers(token.actor).find((candidate) => powerKind(candidate.name) === "valorhorrify");
    const names = item ? ForcePowers.entries(item).map((entry) => norm(entry.name)) : [];
    if (!names.includes("buoybane")) continue;
    const band = names.includes("rangeimproved") ? "long" : names.includes("range") ? "medium" : "short";
    if (BANDS.indexOf(RangeBands.measure(own, token)?.band) > BANDS.indexOf(band)) continue;
    const sides = [own.document.disposition, token.document.disposition];
    const field = sides[0] === sides[1] ? "ability" : sides[0] * sides[1] < 0 ? "difficulty" : null;
    const count = Math.ceil(forceMax(token.actor) / 2);
    if (!field || count <= best[field]) continue;
    best[field] = count;
    best.names.push(t(field === "ability" ? "Dialog.Buoy" : "Dialog.Bane", { name: token.name, count }));
  }
  return best;
}

/** Suppress: Stillness, while every Force die is committed. */
export function stillness(actor) {
  const max = forceMax(actor);
  if (!ForceEffects.enabled || !max || nat(actor.system?.stats?.forcePool?.value) < max) return false;
  return ForcePowers.powers(actor).some((item) => powerKind(item.name) === "suppress" && ForcePowers.entries(item).some((entry) => norm(entry.name) === "stillness"));
}

/** Called once at init: this file and force-effects.js are part of one import cycle, so nothing may run at load. */
export const connectRules = () => ForceEffects.connect(RULES);
