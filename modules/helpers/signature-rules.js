/**
 * What signature abilities DO: the effect buttons of an ability's chat card (signature-abilities.js), one function per
 * ability, keyed by its name. Its numbers follow the learned upgrades: by name (`ctx.rank`, `ctx.has`), or by what an
 * upgrade says where several share a name (`ctx.says`), so a renamed upgrade needs a change here. What the table has to
 * judge (what a revelation reveals, which check a favor helps with) is left to it, or offered as a tick box.
 *
 * An effect is markers, as the Force powers' are, and read by the same code (helpers/force-effects.js: `forceSituation`,
 * `forceOption`, `forceCrits`, `forceQuality`). Their tools start with "talent-sig-" and they carry `signatureFx`
 * `{user, item, name}` in place of `forceFx`, since nothing that ends Force powers ends them. Flags of their own:
 *   signatureDuel          {with: [uuids]}: only these may attack the bearer or be attacked by it (a warning)
 *   signatureNoSoak        {user}: the user and its allies within medium range may ignore the bearer's soak (Apply Damage)
 *   signatureHalve         {uses}: hits the bearer may halve each round (Apply Damage; `forceUsed` counts them)
 *   signatureInterception  {strain}: Parry / Reflect takes the uncommitted Force Rating more off a hit (Apply Damage;
 *                          `forceUsed.kinds` says which of the two was used this round)
 *   signatureAutoCrit      a hit that wounds a vehicle or a droid opens the Critical roller (Apply Damage)
 *   signatureDemise        a Critical on a rival incapacitates it (Apply Crit)
 *   signatureCrescendo     {count}: +10 each to the bearer's Critical rolls
 *   signatureFinish        damage per Critical Injury on one hit (Apply Damage)
 *   signatureManeuvers     {max, free}: maneuvers in a turn (Character Pilot)
 *   signatureVigilance     {boost, setback}: Unmatched Vigilance's Group upgrades
 *   grantedTalents         [{name, rank, ...}]: talents the bearer counts as having (ActorFFG)
 *   incomingCritRoll / incomingCritRating  as on an item (helpers/item-rules.js)
 */
import DestinySession from "./destiny-session.js";
import ForceChecks, { skillKeys } from "./force-checks.js";
import ForceEffects, { askForm, flagsOf, forceFree, gainConflict, harm, holding, namesOf, nat, norm, pick, takeBack, targetOf } from "./force-effects.js";
import ForcePoints from "./force-points.js";
import { pickCrits } from "./force-rules.js";
import ForceTalents from "./force-talents.js";
import RangeBands from "./range-bands.js";
import TalentAutomation from "./talent-automation.js";
import TalentUses from "./talent-uses.js";
import { askChoices, askCount, chargeStrain, payDestiny, skillKind, slug, stampUse, tokenOf } from "./talent-combat.js";
import { actedThisRound, mark, skillChanges } from "./talent-tactics.js";
import { applyToTargetActor } from "./gm-bridge.js";
import { NEGATIVE, POSITIVE, addToCard, blanks, changeDice, facesOf } from "./signature-dice.js";
import { AE_TYPES } from "../config/ffg-active-effect-types.js";
import { escapeHTML } from "./html.js";

const TOOL = "talent-sig-";
const SOCIAL = ["charm", "coercion", "deception", "leadership", "negotiation"];
const BARGAIN = ["charm", "coercion", "deception", "negotiation"];
const BANDS = ["engaged", "short", "medium", "long", "extreme"];
const t = (key, data) => (data ? game.i18n.format(`SWFFG.Signature.${key}`, data) : game.i18n.localize(`SWFFG.Signature.${key}`));
const say = (key, data) => t(`Done.${key}`, data);
const add = (path, value) => ({ key: `system.stats.${path}`, type: AE_TYPES.ADD, value: String(value) });
const act = (key, icon, run, extra = {}) => ({ key, icon, run, label: t(`Act.${key}`), ...extra });
const me = (ctx) => targetOf(ctx.actor);
const without = (targets, actor) => targets.filter((target) => target.actor.uuid !== actor.uuid);

/** How long an ability lasts, in the markers' terms. */
function lifeOf(ctx, fallback = { encounter: true }) {
  const life = ctx.spec.life;
  if (!life) return fallback;
  if (life.turns) return { untilEndOfNextTurn: true, turnOf: ctx.actor.uuid, extraTurns: life.turns - 1 };
  if (life.rounds !== undefined) return life.rounds ? { rounds: life.rounds } : { thisRound: true };
  return life.session ? { session: true } : { encounter: true };
}

/** Put an effect on a target. @returns {Promise<{uuid: string, key: string}>} what End takes off again */
async function put(ctx, target, { key, name, changes = [], flags = {}, life }) {
  const tool = `${TOOL}${key}`;
  if (target.actor.effects.some((effect) => flagsOf(effect).tool === tool)) await applyToTargetActor(target.actor, { type: "remove-marker", key: tool });
  const done = await mark(target.actor, { key: tool, name, img: ctx.power.img || "icons/svg/aura.svg", changes, flags: { ...flags, signatureFx: { user: ctx.actor.uuid, item: ctx.flag.itemId, name: ctx.flag.name } }, life: life ?? lifeOf(ctx) });
  if (!done) throw new Error(game.i18n.localize("SWFFG.GMBridge.NoGM"));
  return { uuid: target.actor.uuid, key: tool };
}

async function putAll(ctx, targets, spec) {
  const marks = [];
  for (const target of targets) marks.push(await put(ctx, target, typeof spec === "function" ? spec(target) : spec));
  return marks;
}

/** The user's allies, picked from those in sight. */
const allies = (ctx, options = {}) => pick(ctx, { max: Infinity, band: "extreme", side: "ally", area: true, ...options });
/** Spend a Destiny Point on an effect. @returns {Promise<?string>} what was paid, null when there is none */
async function destiny(ctx) {
  const empty = DestinySession.emptyReason(DestinySession.side(ctx.actor), 1);
  if (empty) return ui.notifications.warn(empty) && null;
  const paid = await payDestiny(ctx.actor);
  return DestinySession.spentText(paid.side, paid.pool);
}

/** Past the wound threshold, and out of the fight. */
async function incapacitate(target) {
  const wounds = target.actor.system?.stats?.wounds ?? {};
  const delta = nat(wounds.max) + 1 - nat(wounds.value);
  if (delta > 0) await applyToTargetActor(target.actor, { type: "damage", path: "system.stats.wounds.value", delta });
  const statusId = CONFIG.specialStatusEffects?.DEFEATED;
  if (statusId && !target.actor.statuses?.has(statusId)) await mark(target.actor, { statusId });
}

const isPC = (actor) => actor?.type === "character" || Boolean(actor?.hasPlayerOwner);
const times = (ctx, key) => ctx.applied.filter((entry) => entry.key === key).length;
const warnSilhouette = (target, fits, text) => {
  const size = ForceChecks.silhouette(target);
  if (!fits(size)) ui.notifications.warn(t(`Warn.${text}`, { name: target.name, size }));
};
/** What an effect changes, leaving out what it does not. */
const parts = (changes) => Object.entries(changes).filter(([, count]) => count).map(([key, count]) => t(`Part.${key}`, { count })).join(", ");
/** A tick box in the roll dialog of whoever holds it. */
const option = (key, data = {}, label = {}) => ({ forceOption: { label: t(`Opt.${key}`, label), add: {}, ...data } });

/* -------------------------------------------- */
/*  The abilities                               */
/* -------------------------------------------- */

const RULES = {
  alwaysgetmymark: (ctx) => {
    const quarry = async (key, spec) => {
      const targets = await pick(ctx, { max: 1 });
      if (!targets) return null;
      const [target] = targets;
      return { line: say(key, { name: ctx.actor.name, target: target.name }), targets, marks: [await put(ctx, me(ctx), { key, ...spec(target), life: { session: true } })] };
    };
    return [
      ctx.has("Easy Prey") && act("easyPrey", "crosshairs", () => quarry("easyPrey", (target) => ({ name: t("Mark.easyPrey", { name: target.name }), flags: { forceSituation: [{ side: "own", vs: target.actor.uuid, add: { downgrade: 2 } }] } }))),
      ctx.has("On the Hunt") && act("onTheHunt", "star", () => quarry("onTheHunt", (target) => ({ name: t("Mark.onTheHunt", { name: target.name }), flags: option("onTheHunt", { add: { triumph: 1 }, consume: true }, { name: target.name }) }))),
    ];
  },

  callinginafavor: (ctx) => {
    const greater = ctx.has("Greater Favor");
    return [act("favor", "handshake", async () => ({ line: say(greater ? "favorGreater" : "favor", { name: ctx.actor.name }), marks: [await put(ctx, me(ctx), { key: "favor", name: ctx.flag.name, flags: option(greater ? "favorGreater" : "favor", { strain: 2, add: { success: 1, ...(greater ? { advantage: 1 } : {}) } }), life: { session: true } })] }))];
  },

  counterespionage: (ctx) => [
    ctx.has("Denouement") && act("denouement", "masks-theater", async () => ({ line: say("denouement", { name: ctx.actor.name }), marks: [await put(ctx, me(ctx), { key: "denouement", name: t("Mark.denouement"), flags: { forceSituation: [{ side: "own", noAttack: true, add: { advantage: 2 } }] }, life: { encounter: true } })] })),
    ctx.has("Foiled!") && act("foiled", "user-slash", async () => {
      const targets = await pick(ctx, { max: 1 });
      return targets && { line: say("foiled", { name: targets[0].name }), targets, marks: await putAll(ctx, targets, { key: "foiled", name: t("Mark.foiled"), flags: { forceSituation: [{ side: "own", noAttack: true, add: { threat: 2 } }] }, life: { encounter: true } }) };
    }),
  ],

  deadlyreputation: (ctx) => [
    act("reputation", "skull", async () => {
      let targets = [me(ctx)];
      if (ctx.has("Deadly By Association")) {
        const others = await allies(ctx, { area: "self" });
        if (!others) return null;
        targets = [me(ctx), ...without(others, ctx.actor)];
      }
      const setback = ctx.rank("Add Setback");
      const upgradeDifficulty = ctx.rank("Increase Effect");
      return { line: say("reputation", { names: namesOf(targets), changes: parts({ difficulty: 1, setback, upgraded: upgradeDifficulty }) }), targets, marks: await putAll(ctx, targets, { key: "reputation", name: ctx.flag.name, flags: { forceSituation: [{ side: "against", add: { difficulty: 1, setback, upgradeDifficulty } }] } }) };
    }),
  ],

  diplomaticsolution: (ctx) => [
    ctx.has("Boost Allies") && act("boostSocial", "comments", async () => {
      const targets = await allies(ctx);
      const count = ctx.rank("Boost Allies");
      return targets && { line: say("boostSocial", { names: namesOf(targets), count }), targets, marks: await putAll(ctx, targets, (target) => ({ key: "diplomacy", name: t("Mark.boostSocial", { count }), changes: skillChanges(target.actor, "boost", count, SOCIAL), life: { encounter: true } })) };
    }),
    ctx.has("Violent Consequences") && act("consequences", "gavel", async () => {
      const targets = await pick(ctx, { max: Infinity, band: "extreme", side: "enemy", area: true });
      return targets && { line: say("consequences", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "consequences", name: t("Mark.consequences"), flags: { forceSituation: [{ side: "own", attack: true, add: { failure: 1 } }] }, life: { encounter: true } }) };
    }),
  ],

  fatedduel: (ctx) => [
    act("duel", "hand-fist", async () => {
      const foes = await pick(ctx, { max: 1, side: "enemy", area: true });
      if (!foes) return null;
      const [foe] = foes;
      const duelists = [me(ctx)];
      if (ctx.has("Fateful Ally")) {
        const own = tokenOf(ctx.actor);
        const near = (canvas?.tokens?.placeables ?? []).filter((token) => own && token.actor && token !== own && token.actor.uuid !== foe.actor.uuid && token.document.disposition === own.document.disposition);
        const answer = near.length ? await askChoices({ title: ctx.flag.name, hint: t("Ask.FatefulAlly"), max: 1, choices: near.map((token) => ({ value: token.document.uuid, label: token.name })) }) : { values: [] };
        if (!answer) return null;
        const token = near.find((candidate) => candidate.document.uuid === answer.values[0]);
        if (token) duelists.push(targetOf(token.actor, token));
      }
      const wounds = 4 * ctx.rank("Stand Firm");
      const strain = 4 * ctx.rank("Persevere");
      const force = ctx.has("The Force Wills It");
      const marks = await putAll(ctx, duelists, (target) => ({
        key: "duel",
        name: t("Mark.duel", { name: foe.name }),
        changes: [wounds && add("wounds.max", wounds), strain && nat(target.actor.system?.stats?.strain?.max) && add("strain.max", strain), force && nat(target.actor.system?.stats?.forcePool?.max) && add("forcePool.max", 1)].filter(Boolean),
        flags: { signatureDuel: { with: [foe.actor.uuid] } },
        life: { encounter: true },
      }));
      marks.push(await put(ctx, foe, { key: "duel", name: t("Mark.duel", { name: namesOf(duelists) }), flags: { signatureDuel: { with: duelists.map((target) => target.actor.uuid) } }, life: { encounter: true } }));
      return { line: say("duel", { names: namesOf(duelists), target: foe.name }), targets: foes, marks };
    }),
    ctx.has("Inspiration") && act("inspiration", "users", async () => {
      const targets = await allies(ctx);
      const count = ctx.rank("Inspiration");
      return targets && { line: say("boostAll", { names: namesOf(targets), count }), targets, marks: await putAll(ctx, targets, (target) => ({ key: "inspiration", name: t("Mark.inspiration", { count }), changes: skillChanges(target.actor, "boost", count), life: { encounter: true } })) };
    }),
  ],

  lastonestanding: (ctx) => [
    act("eliminate", "skull-crossbones", async () => {
      const own = tokenOf(ctx.actor);
      const side = own?.document.disposition ?? CONST.TOKEN_DISPOSITIONS.FRIENDLY;
      const foe = -side || CONST.TOKEN_DISPOSITIONS.HOSTILE;
      const max = ctx.rank("Increase Effect");
      const tokens = (canvas?.tokens?.placeables ?? []).filter((token) => token.actor && token.document.disposition === foe && (game.user.isGM || !token.document.hidden) && (token.actor.type === "minion" || (max && token.actor.type === "rival")));
      if (!tokens.length) return ui.notifications.warn(t("Errors.NoMinions")) && null;
      const answer = await askChoices({ title: ctx.flag.name, hint: t(max ? "Ask.EliminateRivals" : "Ask.Eliminate", { max }), choices: tokens.map((token) => ({ value: token.document.uuid, label: token.name, checked: token.actor.type === "minion" })) });
      const chosen = tokens.filter((token) => answer?.values.includes(token.document.uuid)).map((token) => targetOf(token.actor, token));
      if (!chosen.length) return null;
      if (chosen.filter((target) => target.actor.type === "rival").length > max) return ui.notifications.warn(t("Errors.TooManyRivals", { max })) && null;
      for (const target of chosen) await incapacitate(target);
      return { line: say("eliminate", { name: ctx.actor.name, names: namesOf(chosen) }), targets: chosen };
    }),
  ],

  muchtolearn: (ctx) => [
    act("teach", "chalkboard-user", async () => {
      const list = (ctx.actor.talentList ?? []).filter((talent) => talent?.name).sort((a, b) => a.name.localeCompare(b.name));
      if (!list.length) return ui.notifications.warn(t("Errors.NoTalent")) && null;
      const answer = await askForm(ctx.flag.name, t("Ask.Talent"), [{ name: "talent", label: t("Ask.TalentLabel"), options: list.map((talent) => ({ value: talent.name, label: talent.name })), value: list[0].name }]);
      const talent = list.find((candidate) => candidate.name === answer?.talent);
      if (!talent) return null;
      const targets = await pick(ctx, { max: 1 + 2 * ctx.rank("Increase Number"), band: "medium", side: "ally", area: true });
      if (!targets) return null;
      const tiers = [ctx.has("Improve Talent") && "Improved", ctx.has("Supreme Talent") && "Supreme"].filter(Boolean).map((tier) => list.find((candidate) => slug(candidate.name) === slug(`${talent.name} (${tier})`)));
      const granted = [talent, ...tiers].filter(Boolean).map((entry) => ({ name: entry.name, rank: Math.max(1, nat(entry.rank)), isRanked: Boolean(entry.isRanked), description: entry.description ?? "", activation: entry.activation ?? "", activationLabel: entry.activationLabel ?? "" }));
      return { line: say("teach", { names: namesOf(targets), talent: granted.map((entry) => (entry.isRanked ? `${entry.name} ${entry.rank}` : entry.name)).join(", ") }), targets, marks: await putAll(ctx, targets, { key: "teach", name: t("Mark.teach", { talent: talent.name }), flags: { grantedTalents: granted }, life: { encounter: true } }) };
    }),
  ],

  mycity: (ctx) => {
    const skills = [...(ctx.says(/\bto Streetwise and Survival\b/i) ? ["streetwise", "survival"] : []), ...(ctx.says(/\bto Skulduggery and Stealth\b/i) ? ["skulduggery", "stealth"] : [])];
    const downgrade = ctx.says(/\bdowngrade the difficulty of any Stealth check\b/i);
    return [
      (skills.length || downgrade) && act("city", "city", async () => ({ line: say(skills.length ? "city" : "cityStealth", { name: ctx.actor.name, skills: skills.map((name) => name.replace(/^./, (letter) => letter.toUpperCase())).join(", ") }), marks: [await put(ctx, me(ctx), { key: "city", name: ctx.flag.name, changes: skills.length ? skillChanges(ctx.actor, "boost", 1, skills) : [], flags: downgrade ? option("cityStealth", { strain: 2, downgrade: 1, skills: ["stealth"] }) : {}, life: { session: true } })] })),
      act("recall", "map-location-dot", async () => (await chargeStrain(ctx.actor, 2)) && { line: say("recall", { name: ctx.actor.name }) }, { again: true }),
      ctx.says(/\bin cover\b.*\branged defen[cs]e\b/i) && act("cover", "shield", async () => ({ line: say("cover", { name: ctx.actor.name }), marks: [await put(ctx, me(ctx), { key: "city-cover", name: t("Mark.cover"), changes: [add("defence.ranged", 1)], life: { encounter: true } })] }), { again: true }),
    ];
  },

  narrowescape: (ctx) => {
    const threat = ctx.has("Quarrelsome Quarry") ? 1 : 0;
    const failure = ctx.has("Clean Getaway") ? 1 : 0;
    return [
      (threat || failure) && act("pursuers", "person-running", async () => {
        const targets = await pick(ctx, { max: Infinity, band: "extreme", side: "enemy", area: true });
        return targets && { line: say("pursuers", { names: namesOf(targets), name: ctx.actor.name }), targets, marks: await putAll(ctx, targets, { key: "pursuers", name: t("Mark.pursuers", { name: ctx.actor.name }), flags: option("pursuers", { add: { threat, failure } }, { name: ctx.actor.name }), life: { session: true } }) };
      }),
    ];
  },

  peerlessinterception: (ctx) => [
    act("interception", "shield-halved", async () => ({ line: say("interception", { name: ctx.actor.name, count: forceFree(ctx.actor) }), marks: [await put(ctx, me(ctx), { key: "interception", name: ctx.flag.name, flags: { signatureInterception: { strain: ctx.has("Reduce Strain") } } })] })),
  ],

  prophecy: (ctx) => {
    const spoken = ctx.applied.filter((entry) => ["prophecy", "againstFate"].includes(entry.key));
    const boost = ctx.has("Flow of the Universe");
    return [
      act("prophecy", "eye", async () => {
        const answer = await askForm(ctx.flag.name, t("Ask.Prophecy"), [{ name: "event", label: t("Ask.ProphecyLabel"), text: "" }]);
        const event = String(answer?.event ?? "").trim().slice(0, 200);
        if (!event) return null;
        return { line: say("prophecy", { name: ctx.actor.name, event }), marks: [await put(ctx, me(ctx), { key: "prophecy", name: t("Mark.prophecy", { event }), flags: boost ? option("prophecy", { add: { boost: 1 } }) : {}, life: { session: true } })] };
      }),
      ctx.has("Fighting Against Fate", "Doom") && act("againstFate", "hourglass-half", async () => {
        const targets = await pick(ctx, { max: Infinity, band: "extreme", side: "enemy", area: true });
        return targets && { line: say("againstFate", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "against-fate", name: t("Mark.againstFate"), flags: option("againstFate", { add: { setback: 1 } }), life: { session: true } }) };
      }),
      spoken.length && act("fulfil", "star", async () => {
        const paid = await destiny(ctx);
        if (!paid) return null;
        for (const entry of spoken) await takeBack(entry.marks);
        return { line: `${say("fulfil", { name: ctx.actor.name })} ${paid}` };
      }),
    ];
  },

  rousingoratory: (ctx) => [
    act("oratory", "bullhorn", async () => {
      const targets = await allies(ctx, { filter: (actor) => actor.type !== "vehicle" });
      if (!targets) return null;
      const groups = targets.filter((target) => target.actor.type === "minion");
      const others = targets.filter((target) => target.actor.type !== "minion");
      const strain = 4 + 2 * ctx.rank("Raised Spirits");
      const more = 1 + ctx.rank("Reinforcement");
      const lines = [];
      const recovered = await harm(others, "strain", -strain);
      if (recovered.length) lines.push(say("recovered", { names: recovered.join(", ") }));
      for (const target of groups) await applyToTargetActor(target.actor, { type: "damage", path: "system.quantity.max", delta: more });
      if (groups.length) lines.push(say("reinforced", { names: namesOf(groups), count: more }));
      const marks = [];
      if (ctx.has("Reinforcement")) {
        marks.push(...(await putAll(ctx, others, { key: "oratory-wounds", name: t("Mark.oratoryWounds"), changes: [add("wounds.max", 4)], life: { session: true } })));
        if (others.length) lines.push(say("oratoryWounds", { names: namesOf(others) }));
      }
      if (ctx.has("Boost Allies")) {
        const count = ctx.rank("Boost Allies");
        marks.push(...(await putAll(ctx, targets, (target) => ({ key: "oratory", name: t("Mark.inspiration", { count }), changes: skillChanges(target.actor, "boost", count), life: { encounter: true } }))));
        lines.push(say("boostAll", { names: namesOf(targets), count }));
      }
      return { line: lines.join(" ") || say("nothing"), targets, marks };
    }),
  ],

  thebiggertheyare: (ctx) => {
    const max = 2 + ctx.rank("Increase Silhouette");
    const nominate = async (key, paid = "") => {
      const targets = await pick(ctx, { max: 1 });
      if (!targets) return null;
      warnSilhouette(targets[0], (size) => size <= max, "TooBig");
      const cost = paid ? await destiny(ctx) : "";
      if (cost === null) return null;
      return { line: `${say("bigger", { name: ctx.actor.name, target: targets[0].name })} ${cost}`.trim(), targets, marks: await putAll(ctx, targets, { key: "bigger", name: ctx.flag.name, flags: { signatureNoSoak: { user: ctx.actor.uuid } } }) };
    };
    return [act("bigger", "bullseye", () => nominate("bigger")), ctx.has("Ongoing Salvo") && times(ctx, "bigger") && act("salvo", "burst", () => nominate("salvo", true), { again: true })];
  },

  thehardertheyfall: (ctx) => [
    act("harder", "hammer", async () => {
      const max = ctx.rank("Increase Number");
      let targets = [me(ctx)];
      if (max) {
        const others = await pick(ctx, { max, band: "medium", side: "ally", area: true });
        if (!others) return null;
        targets = [me(ctx), ...without(others, ctx.actor)];
      }
      const defence = ctx.rank("Ignore Defenses");
      return { line: say(defence ? "harderDefence" : "harder", { names: namesOf(targets), count: defence }), targets, marks: await putAll(ctx, targets, { key: "harder", name: ctx.flag.name, flags: { signatureAutoCrit: true, ...(defence ? { forceSituation: [{ side: "own", attack: true, add: { defence } }] } : {}) }, life: { encounter: true } }) };
    }),
  ],

  thisoneismine: (ctx) => [
    act("shipDuel", "jet-fighter", async () => {
      const vehicle = ctx.actor.type === "vehicle" ? ctx.actor : ForceTalents.vehicleOf(ctx.actor);
      if (!vehicle) return ui.notifications.warn(t("Errors.NoVehicle")) && null;
      const targets = await pick(ctx, { max: 1, filter: (actor) => actor.type === "vehicle" && actor.uuid !== vehicle.uuid });
      if (!targets) return null;
      const own = targetOf(vehicle);
      const size = ForceChecks.silhouette(own);
      const spread = ctx.rank("Change Silhouette");
      warnSilhouette(targets[0], (theirs) => Math.abs(theirs - size) <= spread, "Silhouette");
      const evasion = ctx.has("Evasion") ? { incomingUpgrades: ctx.rank("Evasion") } : {};
      const marks = [await put(ctx, own, { key: "ship-duel", name: t("Mark.duel", { name: targets[0].name }), flags: { signatureDuel: { with: [targets[0].actor.uuid] }, ...evasion } })];
      marks.push(await put(ctx, targets[0], { key: "ship-duel", name: t("Mark.duel", { name: own.name }), flags: { signatureDuel: { with: [vehicle.uuid] } } }));
      return { line: say("duel", { names: own.name, target: targets[0].name }), targets, marks };
    }),
  ],

  unexpecteddemise: (ctx) => {
    const removeSetback = ctx.rank("Reduce Setback");
    return [act("demise", "crosshairs", async () => ({ line: say("demise", { name: ctx.actor.name }), marks: [await put(ctx, me(ctx), { key: "demise", name: ctx.flag.name, flags: { signatureDemise: true, ...option("demise", { attack: true, add: { triumph: 1 } }), ...(removeSetback ? { forceSituation: [{ side: "own", attack: true, add: { removeSetback } }] } : {}) } })] }))];
  },

  unmatchedambition: (ctx) => {
    const max = 1 + ctx.rank("Increase Number");
    const left = max - times(ctx, "succeed");
    if (left <= 0) return [];
    return [
      act("succeed", "check", async () => {
        const triumph = ctx.has("True Ambition") ? await askForm(ctx.flag.name, t("Ask.Ambition"), [{ name: "result", label: t("Ask.Result"), options: [{ value: "success", label: t("Ask.ResultSuccess") }, { value: "triumph", label: t("Ask.ResultTriumph") }], value: "success" }]) : { result: "success" };
        return triumph && { line: say(triumph.result === "triumph" ? "succeedTriumph" : "succeed", { name: ctx.actor.name, left: left - 1 }) };
      }, { again: true, hint: t("Note.Ambition", { left }) }),
    ];
  },

  unmatchedauthority: (ctx) => {
    const strain = 2 * ctx.rank("Firm Resolve");
    return [
      act("authority", "flag", async () => ({ line: say(strain ? "authorityStrain" : "authority", { name: ctx.actor.name, count: strain }), marks: [await put(ctx, me(ctx), { key: "authority", name: ctx.flag.name, changes: strain ? [add("strain.max", strain)] : [] })] })),
      act("aid", "hand-holding-hand", async () => {
        const targets = await pick(ctx, { max: 1, side: "ally", area: true });
        if (!targets) return null;
        const answer = await askForm(ctx.flag.name, t("Ask.Aid"), [
          { name: "downgrade", label: t("Ask.Downgrade"), min: 0, max: 5, value: 1 },
          ...(ctx.has("Reduce Difficulty") ? [{ name: "reduce", label: t("Ask.Reduce"), min: 0, max: 5, value: 0 }] : []),
          ...(ctx.has("Remove Setback") ? [{ name: "setback", label: t("Ask.RemoveSetback"), min: 0, max: 5, value: 0 }] : []),
        ]);
        const downgrade = nat(answer?.downgrade);
        const reduceDifficulty = nat(answer?.reduce);
        const removeSetback = nat(answer?.setback);
        const strain = 2 * (downgrade + reduceDifficulty + removeSetback);
        if (!strain) return null;
        await chargeStrain(ctx.actor, strain);
        // a marker of its own each time: a check may be helped several times over
        return { line: say("aid", { name: ctx.actor.name, target: targets[0].name, changes: parts({ downgraded: downgrade, reduced: reduceDifficulty, lessSetback: removeSetback }), strain }), targets, marks: await putAll(ctx, targets, { key: `aid-${foundry.utils.randomID(4)}`, name: t("Mark.aid", { name: ctx.actor.name }), flags: { forceSituation: [{ side: "own", floor: 1, add: { downgrade, reduceDifficulty, removeSetback }, use: "once" }] } }) };
      }, { again: true }),
    ];
  },

  unmatchedcalibration: (ctx) => [
    act("reroll", "dice", async () => {
      const [remove, minimize, optimize] = ["Remove Setback", "Minimize Risk", "Optimization"].map((name) => ctx.has(name));
      const ways = { SetbackDie: remove && { value: "remove", label: t("Dice.Remove") }, ChallengeDie: minimize && { value: "DifficultyDie", label: t("Dice.AsDifficulty") }, AbilityDie: optimize && { value: "ProficiencyDie", label: t("Dice.AsProficiency") } };
      return changeDice(ctx, {
        classes: [...POSITIVE, ...NEGATIVE],
        max: 2 + ctx.rank("Increase Number"),
        hint: t("Ask.Reroll", { max: 2 + ctx.rank("Increase Number") }),
        ally: ctx.has("Shared Acumen") ? "short" : null,
        waysOf: (die) => [{ value: "reroll", label: t("Dice.Reroll") }, ways[die.cls]].filter(Boolean),
        limits: (picks) => (["DifficultyDie", "ProficiencyDie"].some((way) => picks.filter((entry) => entry.way === way).length > 1) ? t("Errors.OneOfEach") : null),
      });
    }),
  ],

  unmatchedconnection: (ctx) => [
    act("connect", "link", async () => {
      const targets = await pick(ctx, { max: 1, band: "medium" });
      if (!targets) return null;
      const count = 1 + ctx.rank("Increase Effect");
      const bond = (holder, other) => ({
        key: "connection",
        name: t("Mark.connection", { name: other.name }),
        flags: { forceSituation: [
          { side: "against", by: other.actor.uuid, skills: ["coercion", "deception"], orAttack: true, add: { upgradeDifficulty: count } },
          { side: "own", vs: other.actor.uuid, skills: ["charm", "negotiation", "leadership"], add: { upgrade: count } },
        ] },
      });
      return { line: say("connect", { name: ctx.actor.name, target: targets[0].name, count }), targets, marks: [await put(ctx, me(ctx), bond(me(ctx), targets[0])), await put(ctx, targets[0], bond(targets[0], me(ctx)))] };
    }),
  ],

  unmatchedcourage: (ctx) => {
    if (ctx.flag.stage === "tough") {
      return [act("removeCrit", "kit-medical", async () => {
        const crits = await pickCrits(ctx.actor, Infinity, 1, ctx.flag.name);
        if (!crits) return null;
        await applyToTargetActor(ctx.actor, { type: "heal-crit", itemIds: crits.map((item) => item.id), undone: true });
        return { line: say("removeCrit", { name: ctx.actor.name, crit: crits[0].name }) };
      })];
    }
    const finish = ctx.has("Finish the Job");
    return [
      act("courage", "heart", async () => {
        const crits = ctx.actor.items.filter((item) => item.type === "criticalinjury" && !item.flags?.starwarsffg?.critSuppressed);
        if (crits.length) await ctx.actor.updateEmbeddedDocuments("Item", crits.map(ignoreCrit));
        return { line: say("courage", { name: ctx.actor.name }), marks: [await put(ctx, me(ctx), { key: "courage", name: ctx.flag.name, flags: { signatureCourage: true, forceCrits: crits.map((item) => item.id), ...(finish ? { signatureFinish: 2 } : {}), ...(ctx.has("Survivor") ? option("survivor", { add: { boost: ctx.rank("Survivor") }, skills: ["resilience", "medicine"] }, { count: ctx.rank("Survivor") }) : {}) } })] };
      }),
      ctx.has("Too Tough to Die") && times(ctx, "courage") && act("tough", "dumbbell", async () => {
        const { default: SignatureAbilities } = await import("./signature-abilities.js");
        const [skill] = skillKeys(ctx.actor, ["Resilience"]);
        if (skill) await SignatureAbilities.roll(ctx.actor, { skill, difficulty: 3, title: t("Act.tough"), flag: { ...ctx.flag, name: `${ctx.flag.name}: ${t("Act.tough")}`, stage: "tough", destiny: 0, spent: null } });
        return null;
      }),
    ];
  },

  unmatcheddestiny: (ctx) => [
    act("rerollForce", "jedi", () => {
      const max = 2 + ctx.rank("Increase Number");
      return changeDice(ctx, {
        classes: ["ForceDie"],
        max,
        hint: t("Ask.RerollForce", { max }),
        ally: ctx.has("Shared Destiny") ? "short" : null,
        after: (data, picks) => {
          const pips = { light: nat(data.ffg?.light), dark: nat(data.ffg?.dark) };
          const symbols = {};
          if (ctx.has("Unleashed Power")) for (const side of ["light", "dark"]) symbols[side] = Math.floor(pips[side] / 2);
          if (ctx.has("Triumph of Fate") && Object.keys(pips).some((side) => pips[side] + nat(symbols[side]) >= 5)) symbols.triumph = 1;
          const combined = data.terms.some((term) => [...POSITIVE, ...NEGATIVE].includes(term?.class) && term.results?.length);
          return { symbols, dice: combined && ctx.has("Overwhelming Destiny") ? picks.map(() => "BoostDie") : [], lines: [t("Dice.Conflict")] };
        },
      });
    }),
  ],

  unmatcheddevastation: (ctx) => {
    const max = 1 + ctx.rank("Increase Number");
    const removeSetback = ctx.rank("Remove Setback");
    return [
      times(ctx, "extraAttack") < max && act("extraAttack", "gun", async () => {
        const count = await askCount(ctx.flag.name, t("Ask.Hits"), 5, { initial: Math.min(5, 1 + times(ctx, "extraAttack")) });
        if (!count) return null;
        const marks = [await put(ctx, me(ctx), { key: "extra-attack", name: t("Mark.extraAttack", { count }), flags: { forceSituation: [{ side: "own", attack: true, cap: 5, add: { difficulty: count, removeSetback }, use: "once" }] }, life: { untilEndOfTurn: true, turnOf: ctx.actor.uuid } })];
        // "each successful combat check they have made this round" counts the one the Critical comes from
        if (ctx.has("Deadly Crescendo")) marks.push(await put(ctx, me(ctx), { key: "crescendo", name: t("Mark.crescendo", { count: 10 * (count + 1) }), flags: { signatureCrescendo: count + 1 }, life: { thisRound: true } }));
        return { line: say("extraAttack", { name: ctx.actor.name, count }), marks };
      }, { again: true }),
      ctx.has("Improve Mobility") && act("mobility", "person-running", async () => (await chargeStrain(ctx.actor, 2)) && { line: say("mobility", { name: ctx.actor.name }) }, { again: true }),
    ];
  },

  unmatchedexpertise: (ctx) => {
    const less = ctx.has("Reduce Difficulty") ? 2 : 1;
    const removeSetback = 2 * ctx.rank("Reduce Setback");
    return [act("expertise", "graduation-cap", async () => ({ line: say(removeSetback ? "expertiseSetback" : "expertise", { name: ctx.actor.name, count: less, setback: removeSetback }), marks: [await put(ctx, me(ctx), { key: "expertise", name: ctx.flag.name, flags: { forceSituation: [{ side: "own", career: true, floor: ctx.has("Remove Difficulty") ? 0 : 1, add: { reduceDifficulty: less, removeSetback } }], ...(ctx.has("Superior Reduction") ? option("superiorReduction", { less: 1, consume: true, notCareer: true }) : {}) } })] }))];
  },

  unmatchedferocity: (ctx) => [
    act("ferocity", "fire", async () => {
      const count = 1 + times(ctx, "ferocity");
      let strain = Math.max(0, 4 - ctx.rank("Reduce Strain"));
      let conflict = 1;
      if (ctx.has("Reduce Conflict")) {
        const answer = await askForm(ctx.flag.name, t("Ask.Ferocity"), [{ name: "pay", label: t("Ask.Cost"), options: [{ value: "conflict", label: t("Ask.CostConflict", { strain }) }, { value: "strain", label: t("Ask.CostStrain", { strain: strain + 2 }) }], value: "conflict" }]);
        if (!answer) return null;
        if (answer.pay === "strain") {
          strain += 2;
          conflict = 0;
        }
      }
      await chargeStrain(ctx.actor, strain);
      await gainConflict(ctx.actor, conflict);
      return { line: say(conflict ? "ferocityConflict" : "ferocity", { name: ctx.actor.name, strain, count }), marks: [await put(ctx, me(ctx), { key: "ferocity", name: t("Mark.extraAttack", { count }), flags: { forceSituation: [{ side: "own", attack: true, melee: true, cap: 5, add: { difficulty: count }, use: "once" }] }, life: { untilEndOfTurn: true, turnOf: ctx.actor.uuid } })] };
    }, { again: true }),
  ],

  unmatchedfortune: (ctx) => [
    act("fortune", "clover", async () => {
      const array = ctx.has("Idiot's Array") && !(TalentUses.enabled && TalentUses.used(ctx.actor, slug("Idiot's Array"), "session"));
      let won = false;
      const max = 1 + ctx.rank("Increase Number");
      const done = await changeDice(ctx, {
        classes: ctx.has("Increase Effect") ? [...POSITIVE, ...NEGATIVE] : POSITIVE,
        max,
        hint: t("Ask.Fortune", { max }),
        ally: !ctx.has("Shared Luck") ? null : ctx.says(/\bally within medium range\b/i) ? "medium" : BANDS[Math.min(4, 1 + ctx.rank("Increase Range"))],
        waysOf: (die) => facesOf(die.cls).filter((way) => way.value !== `face:${die.face}`),
        after: (data) => {
          const { all, blank } = blanks(data);
          won = array && all > 0 && 2 * blank >= all;
          return won ? { symbols: { triumph: 2 }, lines: [t("Dice.IdiotsArray")] } : {};
        },
      });
      if (done && won) await stampUse(ctx.actor, "Idiot's Array", "session");
      return done;
    }),
  ],

  unmatchedheroism: (ctx) => {
    const strain = Math.max(0, 2 - ctx.rank("Endurance"));
    return [
      act("heroism", "shield-heart", async () => ({ line: say("heroism", { name: ctx.actor.name }), marks: [await put(ctx, me(ctx), { key: "heroism", name: ctx.flag.name })] })),
      act("intercept", "person-falling-burst", async () => {
        const targets = await pick(ctx, { max: 1, band: ctx.rank("Increase Range") ? "medium" : "short", side: "ally", area: true });
        if (!targets) return null;
        await chargeStrain(ctx.actor, strain);
        return { line: say(strain ? "intercept" : "interceptFree", { name: ctx.actor.name, target: targets[0].name, count: strain }) };
      }, { again: true }),
    ];
  },

  unmatchedingenuity: (ctx) => [
    act("ingenuity", "screwdriver-wrench", async () => {
      const [{ default: AttackBoosts }, { default: ImprovisedWeapons }] = await Promise.all([import("./attack-boosts.js"), import("./improvised-weapons.js")]);
      const vehicle = ForceTalents.vehicleOf(ctx.actor);
      const items = [...ctx.actor.items.filter((item) => ["weapon", "armour"].includes(item.type)), ...(vehicle?.items.filter((item) => item.type === "shipweapon") ?? [])].filter((item) => item.isOwner);
      if (!items.length) return ui.notifications.warn(t("Errors.NoItem")) && null;
      const barred = [!ctx.says(/\bBreach item quality\b/i) && "Breach", !ctx.says(/\bConcussive item quality\b/i) && "Concussive"];
      const qualities = AttackBoosts.list().filter((quality) => !barred.includes(quality.name));
      const choices = qualities.map((quality) => ({ value: quality.name, label: quality.name }));
      const extra = Math.min(4, ctx.triumph);
      const fields = [{ name: "item", label: t("Ask.Item"), options: items.map((item) => ({ value: item.uuid, label: item.name })), value: items[0].uuid }];
      for (let i = 0; i <= extra; i++) {
        fields.push({ name: `quality${i}`, label: t(i ? "Ask.QualityMore" : "Ask.Quality"), options: i ? [{ value: "", label: t("Ask.None") }, ...choices] : choices, value: i ? "" : choices[0].value });
        if (ctx.adv > 0) fields.push({ name: `rating${i}`, label: t("Ask.Rating"), min: 1, max: 1 + ctx.adv, value: 1 });
      }
      const answer = await askForm(ctx.flag.name, t(ctx.adv > 0 ? "Ask.IngenuityAdvantage" : "Ask.Ingenuity", { count: ctx.adv }), fields);
      const item = items.find((candidate) => candidate.uuid === answer?.item);
      if (!item) return null;
      const chosen = [];
      for (let i = 0; i <= extra; i++) if (answer[`quality${i}`]) chosen.push({ name: answer[`quality${i}`], rank: Math.max(1, nat(answer[`rating${i}`])) });
      if (chosen.reduce((sum, entry) => sum + entry.rank - 1, 0) > Math.max(0, ctx.adv)) return ui.notifications.warn(t("Errors.TooMuchAdvantage", { count: ctx.adv })) && null;
      const marks = [];
      const names = [];
      for (const [index, entry] of chosen.entries()) {
        const ranked = qualities.find((quality) => quality.name === entry.name)?.ranked;
        const quality = await ImprovisedWeapons._qualityEntry(entry.name, ranked ? entry.rank : null, item.type === "armour" ? "armour" : "weapon");
        quality._id ??= foundry.utils.randomID();
        await item.update({ "system.itemmodifier": [...(item._source.system?.itemmodifier ?? []), quality] });
        names.push(ranked ? `${entry.name} ${entry.rank}` : entry.name);
        marks.push(await put(ctx, me(ctx), { key: `ingenuity-${index}`, name: t("Mark.ingenuity", { quality: names.at(-1), item: item.name }), flags: { forceQuality: { uuid: item.uuid, id: quality._id, name: quality.name } } }));
      }
      return { line: say("ingenuity", { item: item.name, qualities: names.join(", ") }), marks };
    }),
  ],

  unmatchedinsight: (ctx) => {
    const one = async (key, spec) => {
      const targets = await pick(ctx, { max: 1 });
      return targets && { line: say(key, { name: ctx.actor.name, target: targets[0].name, count: ctx.rank("Leverage") }), targets, marks: [await spec(targets[0])] };
    };
    return [
      act("insight", "eye", async () => {
        const targets = await pick(ctx, { max: 3 + 3 * ctx.rank("Increase Number"), side: "any", area: true, band: "extreme" });
        return targets && { line: say("insight", { name: ctx.actor.name, names: namesOf(targets) }), targets };
      }),
      ctx.has("Leverage") && act("leverage", "scale-unbalanced", () => one("leverage", (target) => put(ctx, me(ctx), { key: "leverage", name: t("Mark.leverage", { name: target.name }), flags: { forceSituation: [{ side: "own", vs: target.actor.uuid, noAttack: true, skills: SOCIAL, add: { upgrade: ctx.rank("Leverage") } }] }, life: { encounter: true } }))),
      ctx.has("Poor Standing") && act("poorStanding", "thumbs-down", () => one("poorStanding", (target) => put(ctx, target, { key: "poor-standing", name: t("Mark.poorStanding"), flags: { forceSituation: [{ side: "own", noAttack: true, skills: SOCIAL, add: { difficulty: 1 } }] }, life: { encounter: true } }))),
      ctx.has("Secret") && act("secret", "user-secret", () => one("secret", (target) => put(ctx, target, { key: "secret", name: t("Mark.secret", { name: ctx.actor.name }), flags: option("secret", { add: { despair: 1 }, skills: SOCIAL, consume: true }, { name: ctx.actor.name }), life: { session: true } }))),
    ];
  },

  unmatchedmobility: (ctx) => {
    const free = ctx.rank("Free Maneuver");
    const changes = [ctx.has("Melee Defense") && add("defence.melee", 1), ctx.has("Ranged Defense") && add("defence.ranged", 1)].filter(Boolean);
    return [act("mobilityOn", "shoe-prints", async () => ({ line: say(free ? "mobilityOnFree" : "mobilityOn", { name: ctx.actor.name, free }), marks: [await put(ctx, me(ctx), { key: "mobility", name: ctx.flag.name, changes, flags: { signatureManeuvers: { max: 3, free } } })] }))];
  },

  unmatchednegotiations: (ctx) => {
    const removeSetback = ctx.says(/\bremove \[SE(?:TBACK)?\] from any checks\b/i) ? 1 : 0;
    return [
      act("negotiate", "scale-balanced", async () => ({ line: say("negotiate", { name: ctx.actor.name }), marks: [await put(ctx, me(ctx), { key: "negotiate", name: ctx.flag.name, flags: { forceSituation: [{ side: "own", noAttack: true, skills: BARGAIN, add: { noChallenge: 1, removeSetback } }] } })] })),
      ctx.has("Increase Effect") && act("negotiateAllies", "people-group", async () => {
        const targets = await pick(ctx, { max: Infinity, band: ctx.says(/\bto medium range\b/i) ? "medium" : "engaged", side: "ally", area: true });
        return targets && { line: say("negotiateAllies", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "negotiate-ally", name: ctx.flag.name, flags: { forceSituation: [{ side: "own", noAttack: true, skills: BARGAIN, add: { downgrade: 1, removeSetback } }] } }) };
      }),
      ctx.has("Add Triumph") && act("addTriumph", "star", () => addToCard(ctx, { symbols: { triumph: 1 }, skills: BARGAIN, filter: (message) => !(nat(ForcePoints.roll(message)?.ffg?.success) > 0) }), { again: true }),
    ];
  },

  unmatchedprotection: (ctx) => {
    const uses = 1 + ctx.rank("Additional Reduction");
    const soak = ctx.rank("Soak");
    return [act("protection", "shield-halved", async () => ({ line: say(soak ? "protectionSoak" : "protection", { name: ctx.actor.name, count: uses, soak }), marks: [await put(ctx, me(ctx), { key: "protection", name: ctx.flag.name, changes: soak ? [add("soak.value", soak)] : [], flags: { signatureHalve: { uses } } })] }))];
  },

  unmatchedpursuit: (ctx) => {
    const strain = Math.max(0, 2 - ctx.rank("Endurance"));
    return [
      act("quarry", "crosshairs", async () => {
        const targets = await pick(ctx, { max: 1, band: ctx.has("Increase Range") ? "long" : "medium" });
        return targets && { line: say("quarry", { name: ctx.actor.name, target: targets[0].name }), targets, marks: await putAll(ctx, targets, { key: "quarry", name: t("Mark.quarry", { name: ctx.actor.name }) }) };
      }),
      act("keepPace", "person-running", async () => {
        await chargeStrain(ctx.actor, strain);
        return { line: say(strain ? "keepPace" : "keepPaceFree", { name: ctx.actor.name, count: strain }) };
      }, { again: true }),
    ];
  },

  unmatchedsurvivability: (ctx) => [
    act("survive", "jet-fighter-up", async () => {
      const vehicle = ctx.actor.type === "vehicle" ? ctx.actor : ForceTalents.vehicleOf(ctx.actor);
      if (!vehicle) return ui.notifications.warn(t("Errors.NoVehicle")) && null;
      const target = targetOf(vehicle);
      const max = 3 + ctx.rank("Change Silhouette");
      warnSilhouette(target, (size) => size <= max, "TooBig");
      const roll = 10 * ctx.rank("Durability");
      const rating = ctx.rank("Reinforcement");
      return { line: [say("survive", { name: target.name }), (roll || rating) && say("surviveCrits", { changes: parts({ critRoll: roll, critRating: rating }) })].filter(Boolean).join(" "), targets: [target], marks: [await put(ctx, target, { key: "survive", name: ctx.flag.name, flags: { ...(roll ? { incomingCritRoll: -roll } : {}), ...(rating ? { incomingCritRating: rating } : {}) } })] };
    }),
  ],

  unmatchedteamwork: (ctx) => {
    const symbols = ctx.says(/\binstead adds \[TR/i) ? { triumph: 1 } : ctx.says(/\binstead adds \[SU\w*\]\s*\[AD/i) ? { success: 1, advantage: 1 } : ctx.says(/\binstead adds \[SU/i) ? { success: 1 } : { boost: 1 };
    const removeSetback = ctx.rank("Remove Setback");
    return [
      act("assist", "hands-helping", async () => {
        const targets = await pick(ctx, { max: 1, band: BANDS[Math.min(4, ctx.rank("Increase Range"))], side: "ally", area: true });
        if (!targets) return null;
        const added = Object.entries(symbols).map(([symbol, value]) => t(`Symbol.${symbol}`, { count: value })).join(", ");
        const healed = ctx.has("Camaraderie") ? (await harm([me(ctx)], "strain", -2)).length : 0;
        return { line: say(healed ? "assistHealed" : "assist", { name: ctx.actor.name, target: targets[0].name, added }), targets, marks: await putAll(ctx, targets, { key: "assist", name: t("Mark.assist", { name: ctx.actor.name }), flags: { forceSituation: [{ side: "own", add: { ...symbols, removeSetback }, use: "once" }] }, life: { encounter: true } }) };
      }, { again: true, hint: t("Note.Assist") }),
    ];
  },

  unmatchedtradecraft: (ctx) => {
    const max = 1 + ctx.rank("Increase Number");
    return [
      act("tradecraft", "user-secret", () => changeDice(ctx, {
        classes: ["DifficultyDie", ...(ctx.has("Remove Setback", "Increase Effect (Setback)") ? ["SetbackDie"] : []), ...(ctx.has("Remove Challenge", "Increase Effect (Challenge)") ? ["ChallengeDie"] : [])],
        max,
        hint: t("Ask.RemoveDice", { max }),
        // "Computers" is both Computers skills where the list splits it
        skills: skillKeys(ctx.actor, ["Deception", ...ctx.spec.skills]).map(norm),
        waysOf: () => [{ value: "remove", label: "" }],
      })),
    ];
  },

  unmatchedvigilance: (ctx) => {
    const boost = ctx.has("Group Vigilance");
    const setback = ctx.has("Group Preparation");
    const rounds = ctx.rank("Duration");
    return [
      (boost || setback) && act("vigilance", "eye", async () => {
        const targets = await allies(ctx, { area: "self", self: true, filter: isPC });
        return targets && { line: say(boost && setback ? "vigilanceBoth" : boost ? "vigilance" : "preparation", { names: namesOf(targets) }), targets, marks: await putAll(ctx, targets, { key: "vigilance", name: ctx.flag.name, flags: { signatureVigilance: { boost, setback } }, life: rounds ? { rounds } : { thisRound: true } }) };
      }),
    ];
  },
};

/** What an ability brings that has nobody to put it on: said on the card. */
const NOTES = {
  shadowlord: (ctx) => {
    if (ctx.failed) return [];
    const groups = ctx.rank("Additional Minions");
    const rivals = ctx.rank("Summon Rival");
    return [t("Note.Minions", { count: 2 + ctx.net }), groups && t("Note.Groups", { count: groups }), rivals && t("Note.Rivals", { count: rivals })];
  },
  inventivecreation: (ctx) => (ctx.failed ? [] : [t("Note.Rarity", { count: 5 + ctx.rank("Increase Rarity") })]),
  narrowescape: (ctx) => (ctx.failed || !ctx.rank("Increase Effect") ? [] : [t("Note.Escape", { count: ctx.rank("Increase Effect") * nat(ctx.actor?.system?.characteristics?.Cunning?.value) })]),
  unmatchedvigilance: (ctx) => [t("Note.Initiative", { count: 1 + ctx.rank("Duration") })],
  unmatchedambition: (ctx) => [t("Note.Ambition", { left: Math.max(0, 1 + ctx.rank("Increase Number") - times(ctx, "succeed")) })],
};

const ignoreCrit = (item) => ({ _id: item.id, "flags.starwarsffg.critSuppressed": true, "flags.starwarsffg.forceIgnored": true });
const list = (rules, ctx) => {
  try {
    return (rules[ctx.kind]?.(ctx) ?? []).filter(Boolean);
  } catch (err) {
    CONFIG.logger?.warn?.(`Signature abilities: could not read ${ctx.flag.name}`, err);
    return [];
  }
};

export default class SignatureRules {
  static get enabled() {
    return TalentAutomation.enabled;
  }

  static actions(ctx) {
    return !this.enabled || (ctx.flag.stage && ctx.flag.stage !== "tough") ? [] : list(RULES, ctx);
  }

  static notes(ctx) {
    return !this.enabled || ctx.flag.stage ? [] : list(NOTES, ctx);
  }

  /* -------------------------------------------- */
  /*  Around a check                              */
  /* -------------------------------------------- */

  /** TalentCombat.situation: the duels, and Unmatched Vigilance's dice between the PCs and the NPCs. */
  static situation(actor, weapon, targets, out) {
    if (!weapon) return;
    const attackers = [actor, weapon.actor].filter(Boolean);
    const uuids = attackers.map((entry) => entry.uuid);
    for (const effect of new Set(attackers.flatMap((entry) => holding(entry, "signatureDuel")))) {
      const others = targets.filter((target) => !flagsOf(effect).signatureDuel.with.includes(target.actor.uuid));
      if (others.length) out.warnings.push(t("Warn.DuelOwn", { effect: effect.name, names: namesOf(others) }));
    }
    for (const target of targets) {
      for (const effect of holding(target.actor, "signatureDuel")) {
        if (!uuids.some((uuid) => flagsOf(effect).signatureDuel.with.includes(uuid))) out.warnings.push(t("Warn.DuelTheirs", { name: target.name, effect: effect.name }));
      }
    }
    if (isPC(actor)) {
      const [vigilance] = holding(actor, "signatureVigilance").filter((effect) => flagsOf(effect).signatureVigilance.boost);
      const late = vigilance ? targets.find((target) => !isPC(target.actor) && actedThisRound(target)) : null;
      if (late) {
        out.boost += 1;
        out.boostOver = (out.boostOver ?? 0) + 1;
        out.lines.push(t("Lines.Vigilance", { effect: vigilance.name, name: late.name }));
      }
    } else {
      for (const target of targets) {
        const [ready] = isPC(target.actor) ? holding(target.actor, "signatureVigilance").filter((effect) => flagsOf(effect).signatureVigilance.setback) : [];
        if (!ready || !ForceEffects._roundKey() || actedThisRound(target)) continue;
        out.setback = (out.setback ?? 0) + 1;
        out.lines.push(t("Lines.Preparation", { effect: ready.name, name: target.name }));
        break;
      }
    }
  }

  /* -------------------------------------------- */
  /*  Damage and Critical Injuries                */
  /* -------------------------------------------- */

  /** Finish the Job, as one of Apply Damage's rows for one hit. */
  static damageRow(attacker) {
    const [effect] = holding(attacker, "signatureFinish");
    const crits = effect ? attacker.items.filter((item) => item.type === "criticalinjury").length : 0;
    const damage = crits * nat(effect && flagsOf(effect).signatureFinish);
    return damage ? { key: "finish-the-job", talent: "Finish the Job", damage, free: true, checked: true, signature: true, label: t("Damage.Finish", { count: damage, crits }) } : null;
  }

  static damageRowUsed(attacker, damage) {
    return t("Damage.FinishDone", { name: attacker.name, count: damage });
  }

  /** What Apply Damage offers for the target's and the attacker's abilities. */
  static damageState(target, attacker, itemData) {
    const [halve] = holding(target, "signatureHalve");
    const [interception] = holding(target, "signatureInterception");
    const [exposed] = holding(target, "signatureNoSoak");
    const uses = halve ? nat(flagsOf(halve).signatureHalve.uses) || 1 : 0;
    const spent = (effect) => (flagsOf(effect).forceUsed?.round === ForceEffects._roundKey() ? nat(flagsOf(effect).forceUsed?.count) : 0);
    const out = { halve: null, interception: null, noSoak: null };
    if (halve) out.halve = { effect: halve, left: ForceEffects._roundKey() ? Math.max(0, uses - spent(halve)) : uses };
    if (interception) {
      // "the first time they use each talent": Parry answers melee attacks, Reflect ranged ones
      const kind = skillKind(itemData?.system?.skill?.value ?? itemData?.system?.skill);
      const strain = Boolean(flagsOf(interception).signatureInterception.strain);
      const again = Boolean(ForceEffects._roundKey()) && spent(interception) > 0 && (!kind || (flagsOf(interception).forceUsed?.kinds ?? [kind]).includes(kind));
      out.interception = { effect: interception, extra: forceFree(target), kind, strain, free: strain && again };
    }
    if (exposed && attacker && itemData?.type !== "shipweapon") {
      const { user } = flagsOf(exposed).signatureNoSoak;
      const holder = fromUuidSync(user, { strict: false });
      const [own, theirs] = [tokenOf(holder), tokenOf(attacker)];
      const near = own && theirs && own.document.disposition === theirs.document.disposition && ["engaged", "short", "medium"].includes(RangeBands.measure(own, theirs)?.band);
      if (attacker.uuid === user || near) out.noSoak = { effect: exposed };
    }
    return out;
  }

  static damageHTML(state) {
    const row = (input, icon, text) => `<label style="display:flex;gap:0.4em;align-items:center;">${input} <span><i class="fa-solid fa-${icon}"></i> ${escapeHTML(text)}</span></label>`;
    const rows = [];
    if (state.noSoak) rows.push(row('<input type="checkbox" name="signatureNoSoak" checked />', "bullseye", t("Damage.NoSoak", { effect: state.noSoak.effect.name })));
    if (state.halve) rows.push(row(`<input type="number" name="signatureHalve" min="0" max="${state.halve.left}" value="${Math.min(1, state.halve.left)}" style="flex:0 0 3.5em;" />`, "shield-halved", t("Damage.Halve", { effect: state.halve.effect.name, left: state.halve.left })));
    if (state.interception) rows.push(`<p class="notes" style="margin:0;"><i class="fa-solid fa-shield"></i> ${escapeHTML(t(state.interception.free ? "Damage.InterceptionFree" : "Damage.Interception", { effect: state.interception.effect.name, count: state.interception.extra }))}</p>`);
    return rows.length ? `<div class="ffg-force-protect">${rows.join("")}</div>` : "";
  }

  /** One effect's uses this round. */
  static async countRound(actor, effect, count, kind = null) {
    if (!count) return;
    const round = ForceEffects._roundKey();
    if (!round) return;
    const used = flagsOf(effect).forceUsed;
    const same = used?.round === round;
    await ForceEffects.countUse(actor, effect, { round, count: (same ? nat(used.count) : 0) + count, ...(kind ? { kinds: [...new Set([...((same && used.kinds) || []), kind])] } : {}) });
  }

  /** The Harder They Fall: whether a hit that did damage brings a Critical by itself. */
  static autoCrit(attacker, target) {
    return Boolean(attacker) && holding(attacker, "signatureAutoCrit").length > 0 && (target?.type === "vehicle" || TalentAutomation.isDroid(target));
  }

  /** Unexpected Demise: a rival suffering a Critical is out. @returns {Promise<?string>} the line, null when it does not apply */
  static async demise(attacker, target) {
    if (target?.type !== "rival" || !attacker || !holding(attacker, "signatureDemise").length) return null;
    await incapacitate(targetOf(target));
    return t("Damage.Demise", { name: target.name, attacker: attacker.name });
  }

  static critBonus(attacker) {
    return holding(attacker, "signatureCrescendo").reduce((sum, effect) => Math.max(sum, 10 * nat(flagsOf(effect).signatureCrescendo)), 0);
  }

  /** Maneuvers in a turn: {max, free}. */
  static maneuvers(actor) {
    return holding(actor, "signatureManeuvers").reduce((out, effect) => ({ max: Math.max(out.max, nat(flagsOf(effect).signatureManeuvers.max)), free: out.free + nat(flagsOf(effect).signatureManeuvers.free) }), { max: 0, free: 0 });
  }

  static register() {
    // Unmatched Courage: a Critical Injury suffered while it lasts is ignored as well
    Hooks.on("createItem", async (item, options) => {
      const actor = item.actor;
      if (options?.ffgOutcomeUndo || !game.users.activeGM?.isSelf || !actor || item.type !== "criticalinjury") return;
      const [effect] = holding(actor, "signatureCourage");
      if (!effect) return;
      try {
        await actor.updateEmbeddedDocuments("Item", [ignoreCrit(item)]);
        await effect.update({ "flags.starwarsffg.forceCrits": [...(flagsOf(effect).forceCrits ?? []), item.id] });
      } catch (err) {
        CONFIG.logger?.warn?.("Signature abilities: could not ignore a Critical Injury", err);
      }
    });
  }
}
