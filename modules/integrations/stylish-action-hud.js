/**
 * Stylish Action HUD: party cards and an action menu on the canvas, by GlitchSmith.
 *
 * The module knows nothing of this system, but lets a system register an adapter and a theme. This file gives it both,
 * and changes nothing in the module (it is protected: its files are never edited or copied from):
 *
 *   cards    wounds and strain as what was suffered (they may go past the threshold), soak, defence, and the statuses
 *            with their stacks
 *   menu     Attacks, Skills, Maneuvers, Talents, Force, Gear and Turn. Everything goes through what the sheet and the
 *            Character Pilot use, so an attack from here counts the action and opens the same roll dialog
 *            and lists weapons, armour, gear and talents in the order and under the tabs of the sheet (`sheetGroups`)
 *   turn     the module takes the initiative slot's roller for whoever acts. The lit card, the End Turn button and
 *            the strip under the menu go by who claimed the slot (helpers/combat-turns.js)
 *   place    with the Datapad theme, the cards stand in a row above the hotbar until somebody moves them (`placeRow`)
 *            and the Move / Reset buttons over them (`drawPlaceButtons`; also a button in Configure Settings)
 *   theme    "Datapad" (styles/ffg-action-hud.css), chosen in the module's settings or in Playing Tonight
 *
 * A soft dependency: without the module none of the hooks fire and nothing below runs.
 *
 * Row ids are put by the module into an inline handler between quotes, so they hold nothing but letters, digits and
 * "-%._": an item's is `<item id>_<what>` (the module finds the item for the tooltip by the part before the "_"),
 * any other `ffg-<category>-<key, encoded>`.
 */
import CharacterPilot from "../apps/character-pilot.js";
import { DicePoolFFG } from "../dice-pool-ffg.js";
import PopoutEditor from "../popout-editor.js";
import { activeCombat, combatantDisposition, currentCombatant, isActorsTurn, usesSlots } from "../helpers/combat-turns.js";
import AbilityOrganization from "../helpers/ability-organization.js";
import ArmorOrganization from "../helpers/armor-organization.js";
import { turnRestrictions } from "../helpers/crit-automation.js";
import DiceHelpers from "../helpers/dice-helpers.js";
import { GuardedDialogV2 as DialogV2 } from "../helpers/dialog-helpers.js";
import EncounterRecovery from "../helpers/encounter-recovery.js";
import Flashback from "../helpers/flashback.js";
import ForceChecks from "../helpers/force-checks.js";
import ForceEffects from "../helpers/force-effects.js";
import ForcePowers from "../helpers/force-powers.js";
import GearOrganization from "../helpers/gear-organization.js";
import WeaponTiming from "../helpers/weapon-timing.js";
import TalentVeterans from "../helpers/talent-veterans.js";
import { escapeHTML, loc } from "../helpers/html.js";
import MedicalItems from "../helpers/medical-items.js";
import Medicine from "../helpers/medicine.js";
import PcForms from "../helpers/pc-forms.js";
import { shownStat } from "../helpers/shown-stat.js";
import { STATUS, findStatusEffect, stackCount, strainTrack, temporaryStatusEffects } from "../helpers/status-effects.js";
import TalentActions from "../helpers/talent-actions.js";
import TalentOrganization from "../helpers/talent-organization.js";
import TalentUses from "../helpers/talent-uses.js";
import WeaponAmmo from "../helpers/weapon-ammo.js";
import WeaponOrganization from "../helpers/weapon-organization.js";
import SpecialAmmo from "./special-ammo.js";

export const HUD_ID = "stylish-action-hud";
export const THEME = "ffg-datapad";
const PEOPLE = ["character", "nemesis", "rival", "minion"];
const EXTRA_MANEUVER_STRAIN = 2;

const CATEGORIES = [
  { systemId: "ffg-attacks", label: "Attacks", icon: "fa-solid fa-crosshairs" },
  { systemId: "ffg-skills", label: "Skills", icon: "fa-solid fa-dice-d20" },
  { systemId: "ffg-maneuvers", label: "Maneuvers", icon: "fa-solid fa-person-running" },
  { systemId: "ffg-talents", label: "Talents", icon: "fa-solid fa-hand-sparkles" },
  { systemId: "ffg-force", label: "Force", icon: "fa-solid fa-jedi" },
  { systemId: "ffg-gear", label: "Gear", icon: "fa-solid fa-toolbox" },
  { systemId: "ffg-turn", label: "Turn", icon: "fa-solid fa-hourglass-half" },
];
const OWN = new Set(CATEGORIES.map((category) => category.systemId));
/** The dice a pool preview shows, best first. */
const DICE = ["proficiency", "ability", "boost", "force", "setback"];
const SKILL_TABS = ["General", "Social", "Combat", "Knowledge", "Magic"];

/** The sheet lists that can be sorted into tabs of the player's own. */
const ORGANIZED = { weapon: WeaponOrganization, armour: ArmorOrganization, gear: GearOrganization, ability: AbilityOrganization };

const L = "SWFFG.ActionHud";
const t = (key, data) => (data ? game.i18n.format(`${L}.${key}`, data) : game.i18n.localize(`${L}.${key}`));
const pilotText = (key, data) => (data ? game.i18n.format(`SWFFG.Pilot.${key}`, data) : game.i18n.localize(`SWFFG.Pilot.${key}`));
const plain = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const rowId = (category, key) => `${category}-${encodeURIComponent(key).replace(/[!'()*_]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
const isPerson = (actor) => PEOPLE.includes(actor?.type);
const header = (text) => ({ id: "", isHeader: true, name: escapeHTML(text) });
/** The right end of a row; `cost` is markup, and this flag has the module leave its colours to us. */
const meta = (html) => (html ? { cost: `<span class="ffg-ah-meta">${html}</span>`, hasInlineControls: true } : {});
const badge = (text, kind = "") => `<span class="ffg-ah-badge ${kind}">${escapeHTML(text)}</span>`;
const pips = (kind, count) => `<i class="ffg-ah-die ${kind}"></i>`.repeat(Math.max(0, Math.min(10, Number(count) || 0)));

/* -------------------------------------------- */
/*  Menu rows                                   */
/* -------------------------------------------- */

/**
 * The actor's items of a type as its sheet lists them: under the player's own tabs, or one group in the order they were
 * dragged into. Always of the whole list: an item never dragged takes its place from where it stands in it.
 * @returns {{name: string, isDefault: boolean, items: Item[]}[]}
 */
function sheetGroups(actor, type) {
  const items = actor.items.filter((item) => item.type === type).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const { enabled, groups } = ORGANIZED[type].buildGroups(actor, items);
  return enabled ? groups : [{ name: game.i18n.localize(`${ORGANIZED[type].LOC}.DefaultTab`), isDefault: true, items }];
}

/** Groups of rows as one list, each under its name. Groups of one name are one; a lone default group needs no name. */
function underHeaders(groups, { always = false } = {}) {
  const named = new Map();
  for (const { name, isDefault, rows } of groups) {
    if (!rows.length) continue;
    const key = `${isDefault ? "default" : "tab"}:${name}`;
    if (!named.has(key)) named.set(key, { name, isDefault, rows: [] });
    named.get(key).rows.push(...rows);
  }
  const shown = [...named.values()];
  const headers = always || shown.length > 1 || shown.some((group) => !group.isDefault);
  return shown.flatMap(({ name, rows }) => (headers ? [header(name), ...rows] : rows));
}

/**
 * A row is what the module draws ({id, name, img | iconClass, cost, description, isExhausted, ...}) and `run`, what a
 * click does. They are built anew for each drawing and each click, so a click never acts on an old state.
 */
function attackRows(actor) {
  // as on the Character Pilot: what is in hand, or everything carried for adversaries and the empty-handed
  const carried = actor.items.filter((item) => item.type === "weapon" && item.system?.equippable?.carried !== false);
  const equipped = carried.filter((item) => item.system?.equippable?.equipped);
  const weapons = new Set(actor.type === "character" && equipped.length ? equipped : carried);
  const stopped = !!activeCombat() && CharacterPilot.enabled && turnRestrictions(actor).noAction && !CharacterPilot.turnState(actor).actionUsed;
  const attack = (item) => {
    // as it fires with the ammo loaded in it
    const { system } = SpecialAmmo.fired(item);
    const crit = Number(shownStat(system.crit)) || 0;
    const ammo = SpecialAmmo.rounds(item)?.count ?? (WeaponAmmo.tracks(item) ? WeaponAmmo.of(item).value : null);
    const parts = [
      `<b>${escapeHTML(shownStat(system.damage) ?? 0)}</b><small>${loc(`${L}.Damage`)}</small>`,
      crit ? `<b>${crit}</b><small>${loc(`${L}.Crit`)}</small>` : "",
      system.range?.label ? `<small>${loc(system.range.label)}</small>` : "",
      ammo === null ? "" : badge(t("Rounds", { count: ammo }), ammo ? "" : "warn"),
    ];
    return {
      id: `${item.id}_attack`,
      name: escapeHTML(item.name),
      tooltipName: escapeHTML(item.name),
      img: item.img,
      description: item.system.description ?? "",
      isExhausted: stopped || !SpecialAmmo.usable(item),
      ...meta(parts.filter(Boolean).join("")),
      run: () => CharacterPilot.act(actor, "attack", { itemId: item.id }),
    };
  };
  return underHeaders(sheetGroups(actor, "weapon").map(({ items, ...group }) => ({ ...group, rows: items.filter((item) => weapons.has(item)).map(attack) })));
}

/** The dice of a skill's own side: no difficulty, no target. */
function skillPool(actor, skill) {
  try {
    const pool = DiceHelpers.buildSkillPool({ skill, characteristic: actor.system.characteristics?.[skill.characteristic], applyDifficulty: false });
    return DICE.map((kind) => pips(kind, pool[kind])).join("");
  } catch (err) {
    return "";
  }
}

function skillTabs(actor) {
  const items = {};
  for (const [key, skill] of Object.entries(actor.system.skills ?? {})) {
    if (!skill || typeof skill !== "object" || !skill.characteristic) continue;
    const tab = skill.type || "General";
    const label = game.i18n.localize(skill.label ?? key);
    const characteristic = game.i18n.localize(CONFIG.FFG?.characteristics?.[skill.characteristic]?.label ?? skill.characteristic);
    (items[tab] ??= []).push({
      id: rowId("ffg-skills", key),
      name: `${escapeHTML(label)}${skill.careerskill ? ` <i class="ffg-ah-career" aria-label="${loc("SWFFG.SkillsCareerSkill")}"></i>` : ""}`,
      tooltipName: escapeHTML(label),
      sort: label,
      iconClass: `ffg-ah-rank ffg-ah-rank-${Math.max(0, Math.min(6, Number(skill.rank) || 0))}`,
      description: `<p>${loc(`${L}.SkillHint`, { characteristic, rank: Number(skill.rank) || 0 })}</p>`,
      ...meta(`<span class="ffg-ah-dice">${skillPool(actor, skill)}</span>`),
      run: () => {
        // the sheet's own roll reads the skill off the clicked row
        const row = document.createElement("div");
        row.dataset.ability = key;
        return DiceHelpers.rollSkill(actor.sheet, { currentTarget: row }, null);
      },
    });
  }
  for (const rows of Object.values(items)) rows.sort((a, b) => a.sort.localeCompare(b.sort, game.i18n.lang));
  const place = (tab) => (SKILL_TABS.indexOf(tab) + 1 || SKILL_TABS.length + 1);
  const keys = Object.keys(items).sort((a, b) => place(a) - place(b) || a.localeCompare(b));
  return {
    items: Object.fromEntries(keys.map((key) => [key, items[key]])),
    labels: Object.fromEntries(keys.map((key) => [key, SKILL_TABS.includes(key) ? t(`SkillTabs.${key}`) : key])),
  };
}

/** Where the turn stands, read once for the maneuver and turn rows and the strip. */
function turnView(actor) {
  const combat = activeCombat();
  const own = isActorsTurn(actor, combat);
  const counted = CharacterPilot.enabled;
  const state = CharacterPilot.turnState(actor);
  const limits = turnRestrictions(actor);
  const granted = CharacterPilot.grantedManeuvers(actor);
  const capacity = CharacterPilot.capacity(actor, state);
  const max = CharacterPilot.maneuverLimit(actor);
  const blocked = counted && !!combat && !own;
  return { combat, own, counted, state, limits, granted, capacity, max, blocked, noManeuver: blocked && !granted };
}

function pilotRow(actor, category, action, { label, icon, disabled = false, active = false, hint = "", data = {} }) {
  return {
    id: rowId(category, action),
    name: escapeHTML(label),
    tooltipName: escapeHTML(label),
    iconClass: icon,
    description: hint ? `<p>${escapeHTML(hint)}</p>` : "",
    isExhausted: disabled,
    ...meta(active ? badge(t("Active"), "on") : ""),
    run: () => CharacterPilot.act(actor, action, data),
  };
}

function maneuverRows(actor) {
  const { counted, state, limits, capacity, max, blocked, noManeuver } = turnView(actor);
  const row = (action, options) => pilotRow(actor, "ffg-maneuvers", action, options);
  const cover = !!findStatusEffect(actor, STATUS.cover);
  const guarded = !!findStatusEffect(actor, STATUS.guardedStance);
  const track = strainTrack(actor, true);
  const rows = [
    row("aim", { label: pilotText("Maneuver.Aim"), icon: "fa-solid fa-crosshairs", disabled: noManeuver }),
    row("move", { label: pilotText("Maneuver.Move"), icon: "fa-solid fa-person-walking", disabled: noManeuver }),
    row("cover", { label: pilotText(cover ? "Maneuver.LeaveCover" : "Maneuver.TakeCover"), icon: "fa-solid fa-shield", disabled: noManeuver && !cover, active: cover }),
    row("guarded", { label: pilotText("Maneuver.GuardedStance"), icon: "fa-solid fa-shield-halved", disabled: noManeuver || guarded, active: guarded }),
    row("assist", { label: pilotText("Maneuver.Assist"), icon: "fa-solid fa-handshake-angle", disabled: noManeuver }),
    row("gear", { label: `${pilotText("Maneuver.Gear")}${TalentVeterans.quickDraw(actor) ? " (Quick Draw)" : ""}`, icon: "fa-solid fa-gun", disabled: noManeuver && !TalentVeterans.quickDraw(actor) }),
  ];
  if (findStatusEffect(actor, STATUS.prone)) rows.unshift(row("stand-up", { label: CharacterPilot.standUpLabel(actor), icon: "fa-solid fa-person", disabled: noManeuver }));
  for (const { item, label } of WeaponTiming.toPrepare(actor)) {
    rows.push({ ...row("prepare-weapon", { label, icon: "fa-solid fa-screwdriver-wrench", disabled: noManeuver, data: { itemId: item.id } }), id: rowId("ffg-maneuvers", `prepare-${item.id}`) });
  }
  if (counted) {
    rows.push(
      header(t("MoreManeuvers")),
      row("extra-maneuver", {
        label: pilotText(track === "wounds" ? "Turn.ExtraManeuverWounds" : "Turn.ExtraManeuver", { cost: PcForms.extraManeuverStrain(actor, EXTRA_MANEUVER_STRAIN) }),
        icon: "fa-solid fa-forward",
        disabled: blocked || capacity >= max || !track || limits.noStrainManeuver,
      }),
      row("convert-action", {
        label: pilotText("Turn.ActionToManeuver"),
        icon: "fa-solid fa-arrow-right-arrow-left",
        disabled: blocked || state.actionUsed || capacity >= max || limits.noAction,
      }),
      row("grant-maneuver", { label: pilotText("Turn.GrantManeuver"), icon: "fa-solid fa-gift", hint: pilotText("Turn.GrantManeuverHint") })
    );
  }
  return rows;
}

/** The rows of the Use tab as the sheet has their talents and abilities, when either list is organized there. */
function organizedUse(actor, rows, talents) {
  const abilities = AbilityOrganization.isEnabled(actor);
  if (!talents.enabled && !abilities) return null;
  const lists = [
    ...(talents.enabled ? talents.groups.map((group) => ({ ...group, entries: group.talents })) : [{ name: game.i18n.localize("SWFFG.TalentOrganization.DefaultTab"), isDefault: true, entries: actor.talentList ?? [] }]),
    ...sheetGroups(actor, "ability").map((group) => ({ ...group, entries: group.items })),
  ];
  const left = new Set(rows);
  const groups = lists.map(({ name, isDefault, entries }) => ({
    name,
    isDefault,
    rows: entries.flatMap((entry) => {
      const found = [...left].filter((row) => plain(row.talent) === plain(entry.name));
      found.forEach((row) => left.delete(row));
      return found;
    }),
  }));
  return underHeaders([...groups, { name: t("Other"), isDefault: true, rows: [...left] }]);
}

function talentTabs(actor) {
  const { blocked, noManeuver } = turnView(actor);
  const automated = TalentActions.entries(actor);
  const names = new Set(automated.map((entry) => plain(entry.talent)));
  const use = automated.map((entry) => ({
    talent: entry.talent,
    id: rowId("ffg-talents", entry.key),
    name: escapeHTML(entry.label),
    tooltipName: escapeHTML(entry.label),
    iconClass: entry.icon || "fa-solid fa-hand-sparkles",
    description: entry.tooltip ? `<p>${escapeHTML(entry.tooltip)}</p>` : "",
    isExhausted: (blocked && !!entry.action) || (noManeuver && !!entry.maneuver),
    ...meta(entry.used ? badge(pilotText("Talents.Used")) : entry.active ? badge(t("Active"), "on") : entry.action ? badge(pilotText("Action"), "action") : entry.maneuver ? badge(t("Maneuver"), "maneuver") : ""),
    run: () => CharacterPilot.runTalent(actor, entry.key),
  }));
  const limited = TalentUses.enabled ? TalentUses.limited(actor).filter((entry) => !names.has(plain(entry.name))) : [];
  if (limited.length) {
    use.push(header(pilotText("Sections.Talents")));
    for (const entry of limited) {
      use.push({
        talent: entry.name,
        id: rowId("ffg-talents", `use:${entry.name}`),
        name: escapeHTML(entry.name),
        tooltipName: escapeHTML(entry.name),
        iconClass: entry.used ? "fa-solid fa-hourglass-end" : "fa-solid fa-star",
        description: `<p><em>${loc(`SWFFG.TalentUses.Limit.${entry.kind}`)}</em></p>${render(entry.description)}`,
        ...meta(entry.used ? badge(pilotText("Talents.Used")) : ""),
        run: () => TalentUses.use(actor, entry.name),
      });
    }
  }
  // every talent, to read and to send to chat
  const card = (talent, index) => ({
    id: rowId("ffg-talents", `card:${index}:${talent.name}`),
    name: escapeHTML(talent.name),
    tooltipName: escapeHTML(talent.name),
    iconClass: "fa-regular fa-comment",
    description: render(talent.description),
    ...meta(talent.isRanked && Number(talent.rank) > 0 ? badge(t("Rank", { rank: Number(talent.rank) })) : ""),
    run: () => actor.sheet?._itemDetailsToChat?.(talent.itemId, talent.name, !actor.items.get(talent.itemId)),
  });
  const organized = TalentOrganization.buildGroups(actor, actor.talentList);
  // `_index` is the talent's place in the unsorted list, so that a favorite keeps its row when the sheet is rearranged
  const all = organized.enabled
    ? underHeaders(organized.groups.map(({ name, isDefault, talents }) => ({ name, isDefault, rows: talents.map((talent) => card(talent, talent._index)) })))
    : (actor.talentList ?? []).map(card);
  const items = {};
  if (use.length) items.use = organizedUse(actor, use.filter((row) => !row.isHeader), organized) ?? use;
  if (all.length) items.all = all;
  return { items, labels: { use: t("TalentTabs.Use"), all: t("TalentTabs.All") } };
}

const forceMax = (actor) => Number(actor.system?.stats?.forcePool?.max) || 0;
const forceFree = (actor) => Math.max(0, forceMax(actor) - (Number(actor.system?.stats?.forcePool?.value) || 0));

async function rollForcePower(actor, item) {
  const dice = forceFree(actor);
  if (!dice) return ui.notifications.info(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
  const pool = new DicePoolFFG({ force: dice });
  return DiceHelpers.displayRollDialog(await actor.sheet.getData(), pool, `${game.i18n.localize("SWFFG.Rolling")} ${item.name}`, item.name, item);
}

function forceRows(actor) {
  const free = forceFree(actor);
  const rows = [];
  const active = ForceEffects.activeList(actor);
  for (const item of ForcePowers.powers(actor)) {
    rows.push({
      id: `${item.id}_force`,
      name: escapeHTML(item.name),
      tooltipName: escapeHTML(item.name),
      img: item.img,
      description: item.system.description ?? "",
      isExhausted: !free,
      ...meta(`<span class="ffg-ah-dice">${pips("force", free)}</span>`),
      run: () => rollForcePower(actor, item),
    });
    for (const check of ForceChecks.forPower(actor, item)) {
      rows.push({
        id: rowId("ffg-force", `check:${item.id}:${check.id}`),
        name: `<span class="ffg-ah-sub">${escapeHTML(check.label)}</span>`,
        tooltipName: escapeHTML(`${item.name}: ${check.label}`),
        iconClass: `fa-solid fa-${check.icon || "dice-d20"}`,
        favoritable: true,
        run: () => ForceChecks.open(actor, item, check.id),
      });
    }
  }
  if (active.length) {
    rows.push(header(t("ActivePowers")));
    for (const entry of active) {
      rows.push({
        id: rowId("ffg-force", `end:${entry.key}`),
        name: escapeHTML(entry.name),
        tooltipName: escapeHTML(entry.name),
        ...(entry.img ? { img: entry.img } : { iconClass: "fa-solid fa-jedi" }),
        favoritable: false,
        description: `<p>${escapeHTML([entry.power, ...new Set(entry.names)].filter(Boolean).join(" · "))}</p>`,
        ...meta(badge(t("End"), "warn")),
        run: async () => {
          const sure = await DialogV2.confirm({
            window: { title: entry.name },
            content: `<p>${loc(`${L}.EndConfirm`, { name: entry.name })}</p>`,
            classes: ["dialog", "starwarsffg"],
            rejectClose: false,
          });
          if (sure === true) await ForceEffects.endActive(actor, entry.key);
        },
      });
    }
  }
  return rows;
}

function gearRows(actor) {
  const { blocked, state, limits } = turnView(actor);
  const rows = [];
  const recovery = [];
  const lists = { weapon: sheetGroups(actor, "weapon"), armour: sheetGroups(actor, "armour"), gear: sheetGroups(actor, "gear") };
  for (const item of new Set([...lists.gear.flatMap((group) => group.items), ...actor.items])) {
    const kind = item.system?.equippable?.carried === false ? null : MedicalItems.kind(item);
    if (!kind || !MedicalItems.enabled(actor, kind)) continue;
    const count = Number(item.system?.quantity?.value) || 0;
    const heals = MedicalItems.refuses(actor, kind, item) ? 0 : MedicalItems.heals(actor, kind);
    recovery.push({
      kind,
      id: `${item.id}_medical`,
      name: escapeHTML(item.name),
      tooltipName: escapeHTML(item.name),
      img: item.img,
      isExhausted: !count || !heals,
      ...meta(`${badge(t("Heals", { count: heals }), "on")}<small>×${count}</small>`),
      run: () => MedicalItems.useItem(actor, item),
    });
  }
  // the healing box of the sheet, for who tracks no stimpacks as items
  for (const kind of ["stim", "patch"]) {
    if (!["character", "nemesis"].includes(actor.type) || !MedicalItems.enabled(actor, kind) || recovery.some((row) => row.kind === kind)) continue;
    const heals = MedicalItems.heals(actor, kind);
    const label = MedicalItems.label(actor, kind);
    recovery.push({
      id: rowId("ffg-gear", `box:${kind}`),
      name: escapeHTML(label),
      tooltipName: escapeHTML(label),
      iconClass: kind === "patch" ? "fa-solid fa-screwdriver-wrench" : "fa-solid fa-syringe",
      isExhausted: !heals,
      ...meta(badge(t("Heals", { count: heals }), "on")),
      run: () => MedicalItems.apply(actor, kind),
    });
  }
  if (strainTrack(actor, false) === "strain") {
    recovery.push(
      pilotRow(actor, "ffg-gear", "recover-strain", {
        label: pilotText("Recovery.RecoverStrain"),
        icon: "fa-solid fa-spa",
        disabled: !(Number(actor.system.stats.strain?.value) > 0),
        hint: EncounterRecovery.used(actor, "strain") ? pilotText("Recovery.StrainUsed") : "",
      })
    );
  }
  if (Medicine.enabled && Medicine.canHeal(actor)) {
    recovery.push(
      pilotRow(actor, "ffg-gear", "medicine", {
        label: pilotText("Recovery.Medicine"),
        icon: "fa-solid fa-kit-medical",
        disabled: blocked || (!state.actionUsed && limits.noAction),
      })
    );
  }
  if (recovery.length) rows.push(header(pilotText("Sections.Recovery")), ...recovery);

  // the sheet's own groups under our two names, the player's tabs after them
  const listed = (groups, name, use, row) =>
    underHeaders(groups.map((group) => ({ ...group, name: group.isDefault ? name : group.name, rows: group.items.filter((item) => item.system?.equippable?.carried !== false && use(item)).map(row) })), { always: true });
  const worn = (item) => {
    const equipped = !!item.system.equippable?.equipped;
    return {
      id: `${item.id}_equip`,
      name: escapeHTML(item.name),
      tooltipName: escapeHTML(item.name),
      img: item.img,
      ...meta(badge(t(equipped ? "Equipped" : "Stowed"), equipped ? "on" : "")),
      // the two keys the sheet's toggle writes: equipping implies carrying
      run: () => item.update(equipped ? { "system.equippable.equipped": false } : { "system.equippable.equipped": true, "system.equippable.carried": true }),
    };
  };
  const gear = (item) => {
    const count = Number(item.system?.quantity?.value) || 0;
    return {
      id: `${item.id}_gear`,
      name: escapeHTML(item.name),
      tooltipName: escapeHTML(item.name),
      img: item.img,
      ...meta(count > 1 ? `<small>×${count}</small>` : ""),
      run: () => actor.sheet?._itemDetailsToChat?.(item.id, item.name),
    };
  };
  // the two default groups first, so that Equipment is one list
  const equipment = [...lists.weapon, ...lists.armour].sort((a, b) => !!b.isDefault - !!a.isDefault);
  rows.push(...listed(equipment, t("Equipment"), () => true, worn), ...listed(lists.gear, t("Items"), (item) => !MedicalItems.kind(item), gear));
  return rows;
}

/** Whether the open initiative slot is this actor's to claim, or its own claim may be handed back. */
function slotChoice(actor, combat) {
  if (!combat || !usesSlots(combat)) return null;
  const slot = combat.turns?.[combat.turn];
  if (!slot) return null;
  if (isActorsTurn(actor, combat)) return combat.mayReleaseClaim?.(combat.round, slot.id) ? "unclaim" : null;
  if (currentCombatant(combat)) return null;
  const token = actor.token ?? actor.getActiveTokens?.(false, true)?.[0] ?? null;
  if (!token || combatantDisposition(combat.combatants.get(slot.id) ?? slot) !== token.disposition) return null;
  const waiting = combat.combatants.some((c) => c.actor?.uuid === actor.uuid && !c.isDefeated && !combat.findSlotClaims(combat.round, c.id));
  return waiting ? "claim" : null;
}

function turnRows(actor) {
  const { combat, own, counted, state, limits, blocked } = turnView(actor);
  const row = (action, options) => ({ ...pilotRow(actor, "ffg-turn", action, options), favoritable: false });
  const rows = [];
  const slot = slotChoice(actor, combat);
  if (slot === "claim") rows.push(row("claim", { label: game.i18n.localize("SWFFG.Notifications.Combat.Claim.Claim"), icon: "fa-solid fa-hand" }));
  if (combat) rows.push(row("end-turn", { label: pilotText("Turn.End"), icon: "fa-solid fa-forward-step", disabled: !own }));
  if (slot === "unclaim") rows.push(row("unclaim", { label: game.i18n.localize("SWFFG.Notifications.Combat.Claim.UnClaimShort"), icon: "fa-solid fa-hand-back-fist" }));
  if (counted) {
    rows.push(
      row("toggle-action", { label: pilotText(state.actionUsed ? "Turn.RestoreAction" : "Turn.UseAction"), icon: "fa-solid fa-burst", disabled: blocked || (!state.actionUsed && limits.noAction) }),
      row("reset-turn", { label: pilotText("Turn.Reset"), icon: "fa-solid fa-rotate-left" })
    );
  }
  if (Flashback.mayUse(actor)) rows.push(row("flashback", { label: game.i18n.localize("SWFFG.Flashback.Button"), icon: "fa-solid fa-clock-rotate-left", hint: game.i18n.localize("SWFFG.Flashback.Hint") }));
  if (counted) rows.push({ ...row("pilot", { label: game.i18n.localize("SWFFG.Pilot.Title"), icon: "fa-solid fa-gamepad" }), run: () => CharacterPilot.open(actor) });
  return rows;
}

/** Item and talent text: a talent's comes from a tree box, whose dice codes no document prepares. */
function render(text) {
  return text ? PopoutEditor.renderDiceImagesSync(String(text)) : "";
}

/** What a category holds: `{items, labels}`, `items` a list or, with `labels`, one list per tab. */
function categoryData(actor, systemId) {
  switch (systemId) {
    case "ffg-attacks":
      return { items: attackRows(actor) };
    case "ffg-skills":
      return skillTabs(actor);
    case "ffg-maneuvers":
      return { items: maneuverRows(actor) };
    case "ffg-talents":
      return talentTabs(actor);
    case "ffg-force":
      return { items: forceRows(actor) };
    case "ffg-gear":
      return { items: gearRows(actor) };
    case "ffg-turn":
      return { items: turnRows(actor) };
  }
  return { items: [] };
}

const rowsOf = (data) => (Array.isArray(data.items) ? data.items : Object.values(data.items ?? {}).flat());

function categoryOf(id) {
  const tail = String(id).split("_")[1];
  if (tail) return { attack: "ffg-attacks", force: "ffg-force", medical: "ffg-gear", equip: "ffg-gear", gear: "ffg-gear" }[tail] ?? null;
  return CATEGORIES.find((category) => String(id).startsWith(`${category.systemId}-`))?.systemId ?? null;
}

function findRow(actor, id) {
  const systemId = isPerson(actor) ? categoryOf(id) : null;
  return systemId ? rowsOf(categoryData(actor, systemId)).find((row) => row.id === id) ?? null : null;
}

/** A row's name as text: the module and notifications escape it themselves. */
function plainName(row) {
  const box = document.createElement("textarea");
  box.innerHTML = row.tooltipName;
  return box.value;
}

async function guarded(work) {
  try {
    return await work();
  } catch (err) {
    console.error("Star Wars FFG | The action HUD could not do that", err);
    ui.notifications.error(err?.message || game.i18n.localize("SWFFG.Pilot.Errors.Failed"));
  }
}

/* -------------------------------------------- */
/*  The adapter                                 */
/* -------------------------------------------- */

const WOUND_LIKE = /^system\.stats\.(wounds|strain|hullTrauma|systemStrain)(\.value)?$/;

/** A ship has other figures than a person: what its card shows in place of each row, null for none. */
const VEHICLE_ROWS = {
  "system.stats.wounds": ["system.stats.hullTrauma", "SWFFG.VehicleHullTrauma"],
  "system.stats.strain": ["system.stats.systemStrain", "SWFFG.VehicleHullStrain"],
  "system.stats.soak.value": ["system.stats.armour.value", "SWFFG.VehicleArmor"],
  "system.stats.defence.melee": null,
  "system.stats.defence.ranged": null,
};
function vehicleAttributes(attributes) {
  if (!Array.isArray(attributes)) return attributes;
  return attributes.flatMap((row) => {
    if (!(row?.path in VEHICLE_ROWS)) return [row];
    const swap = VEHICLE_ROWS[row.path];
    return swap ? [{ ...row, path: swap[0], label: game.i18n.localize(swap[1]) }] : [];
  });
}

/** Made only when the module asks: the class it extends is the module's. */
function adapterClass(BaseSystemAdapter) {
  return class extends BaseSystemAdapter {
    constructor() {
      super();
      this.systemId = "starwarsffg";
    }

    /* ---- cards ---- */

    getDefaultAttributes() {
      const row = (path, label, color, style, more = {}) => ({ path, label, color, style, icon: "", iconImg: "", x: 0, y: 0, ...more });
      return [
        row("system.stats.wounds", game.i18n.localize("SWFFG.Wounds"), "#e5484d", "bar", { hitFeedback: true, healthRow: true }),
        row("system.stats.strain", game.i18n.localize("SWFFG.Strain"), "#4a9eff", "bar"),
        row("system.stats.soak.value", t("Card.Soak"), "#c7d5e0", "number"),
        row("system.stats.defence.melee", t("Card.Melee"), "#c7d5e0", "number"),
        row("system.stats.defence.ranged", t("Card.Ranged"), "#c7d5e0", "number"),
      ];
    }

    getTrackableAttributes() {
      const stat = (path, label) => ({ path, label: game.i18n.localize(label) });
      return [
        ...this.getDefaultAttributes().map(({ path, label }) => ({ path, label })),
        stat("system.stats.encumbrance", "SWFFG.Encumbrance"),
        stat("system.stats.forcePool", "SWFFG.ForcePool"),
        stat("system.stats.hullTrauma", "SWFFG.VehicleHullTrauma"),
        stat("system.stats.systemStrain", "SWFFG.VehicleHullStrain"),
      ];
    }

    getStats(actor, attributes) {
      if (actor?.type === "homestead") return [];
      if (actor?.type === "vehicle") attributes = vehicleAttributes(attributes);
      return super
        .getStats(actor, attributes)
        // an adversary without a strain track has no strain bar
        .filter((stat) => !(String(stat.path ?? "").startsWith("system.stats.strain") && strainTrack(actor, false) !== "strain"))
        .map((stat) => (WOUND_LIKE.test(String(stat.path ?? "")) ? { ...stat, countsDamage: true } : stat));
    }

    /** Wounds and strain may go past their threshold; the module would stop them there. */
    async updateAttribute(actor, path, input) {
      const found = WOUND_LIKE.exec(String(path));
      if (!found) return super.updateAttribute(actor, path, input);
      const text = String(input ?? "").trim();
      const number = Number(text);
      if (!text || !Number.isFinite(number)) return;
      const current = Number(actor.system.stats?.[found[1]]?.value) || 0;
      const value = Math.max(0, Math.trunc(/^[+-]/.test(text) ? current + number : number));
      if (value !== current) await actor.update({ [`system.stats.${found[1]}.value`]: value });
    }

    getConditions(actor) {
      return temporaryStatusEffects(actor)
        .filter((effect) => !effect.disabled && effect.img)
        .map((effect) => {
          const count = stackCount(effect);
          return { id: effect.id, src: effect.img, name: escapeHTML(effect.name), value: count > 1 ? count : null, description: render(effect.description) };
        });
    }

    /* ---- menu ---- */

    getDefaultLayout() {
      return CATEGORIES.map(({ systemId, label, icon }) => ({ systemId, label: t(`Category.${label}`), icon }));
    }

    getActionCategories(actor) {
      if (actor?.type === "vehicle") {
        const out = [{ id: "ffg-sheet", label: t("Category.Sheet"), icon: "fa-solid fa-address-card", type: "sheet" }];
        if (CharacterPilot.enabled && CharacterPilot.canPilot(actor)) out.unshift({ id: "ffg-vehicle-pilot", label: t("Category.VehiclePilot"), icon: "fa-solid fa-gamepad", type: "system" });
        return out;
      }
      if (!isPerson(actor)) return [{ id: "ffg-sheet", label: t("Category.Sheet"), icon: "fa-solid fa-address-card", type: "sheet" }];
      // A GM may rename, reorder or hide ours in the module's settings. A menu stored before this adapter was there
      // holds none of them: it is left alone and ours are shown.
      const stored = game.settings.get(HUD_ID, "configuration")?.customMenu;
      const own = Array.isArray(stored) && stored.some((entry) => OWN.has(entry?.systemId));
      const categories = own
        ? super.getActionCategories(actor)
        : this.getDefaultLayout().map((category, index) => ({ id: `menu-${index}`, type: "submenu", ...category }));
      return categories.filter((category) => {
        if (category.systemId === "ffg-force") return forceMax(actor) >= 1;
        if (category.systemId === "ffg-turn") return !!activeCombat() || CharacterPilot.enabled;
        return true;
      });
    }

    async _getSystemSubMenuData(actor, systemId, menuData) {
      const title = menuData?.label ?? "";
      if (!OWN.has(systemId)) return super._getSystemSubMenuData(actor, systemId, menuData);
      if (!isPerson(actor)) return { title, theme: THEME, items: [] };
      const { items, labels } = categoryData(actor, systemId);
      const menu = { title, theme: THEME, items };
      if (labels) Object.assign(menu, { hasTabs: true, tabLabels: labels });
      return menu;
    }

    async executeAction(actor, actionId) {
      if (actionId === "ffg-vehicle-pilot") return CharacterPilot.open(actor);
      return super.executeAction?.(actor, actionId);
    }

    async useItem(actor, itemId, event = null) {
      if (!categoryOf(itemId)) return super.useItem(actor, itemId, event);
      const row = findRow(actor, itemId);
      if (!row?.run) return ui.notifications.warn(t("Gone"));
      if (!actor.isOwner) return;
      // a favorite in a quick slot may be pressed while its row is struck out
      if (row.isExhausted) return ui.notifications.warn(t("NotNow", { name: plainName(row) }));
      return guarded(row.run);
    }

    resolveQuickSlotData(actor, itemId) {
      const row = findRow(actor, itemId);
      if (!row) return super.resolveQuickSlotData(actor, itemId);
      const { img, iconClass, tooltipName, description, isExhausted } = row;
      return { ...(img ? { img } : { iconClass }), name: plainName(row), tooltipName, description, isExhausted: !!isExhausted };
    }
  };
}

/**
 * The module stores what a card shows once, the first time it runs in a world, and never fills an empty list again.
 * Switched on before the system had this adapter, it stored no rows (and none of our menu): cards with a name and
 * nothing else. Both are given then. A GM who empties the list later still has our menu stored, and is left alone.
 */
async function fillEmptyCards() {
  if (!game.users.activeGM?.isSelf) return;
  const api = game.modules.get(HUD_ID)?.api;
  const adapter = window.stylishActionHUD?.adapter;
  if (!api?.updateConfiguration || adapter?.systemId !== "starwarsffg") return;
  const { globalAttributes, customMenu } = game.settings.get(HUD_ID, "configuration") ?? {};
  if (!Array.isArray(globalAttributes) || globalAttributes.length) return;
  if (Array.isArray(customMenu) && customMenu.some((entry) => OWN.has(entry?.systemId))) return;
  await api.updateConfiguration({ globalAttributes: adapter.getDefaultAttributes(), customMenu: adapter.getDefaultLayout() });
}

/* -------------------------------------------- */
/*  Turns                                       */
/* -------------------------------------------- */

/** Light the card of whoever is acting. The module lights the one that rolled the slot, or nobody's. */
function fixTurn() {
  const layer = document.getElementById("ib-hud-layer");
  if (!layer) return;
  const combat = activeCombat();
  if (combat && !usesSlots(combat)) return;
  const acting = currentCombatant(combat);
  for (const card of layer.querySelectorAll(".ib-card[id^='ib-card-']")) {
    const lit = !!acting?.actorId && card.id === `ib-card-${acting.actorId}`;
    if (card.classList.contains("is-turn") !== lit) card.classList.toggle("is-turn", lit);
  }
  // what the module takes the mark off again when the turn moves on
  if (window.stylishActionHUD) window.stylishActionHUD.activeCombatantId = acting?.actorId ?? null;
}

/**
 * The threshold behind each wound and strain figure (the module writes the figure alone), and a mark on what is past it.
 * Nobody is down until they are past it: the module greys a card out one wound too early.
 */
function drawThresholds() {
  for (const card of document.querySelectorAll("#ib-hud-layer .ib-card[data-actor-id]")) {
    const actor = game.actors.get(card.dataset.actorId);
    if (!actor) continue;
    for (const row of card.querySelectorAll(".ib-bar-row[data-path]")) {
      const found = WOUND_LIKE.exec(row.dataset.path);
      const value = row.querySelector(".ib-val");
      if (!found || !value) continue;
      const max = Number(actor.system.stats?.[found[1]]?.max) || 0;
      if (max && row.hasAttribute("data-health") && Number(actor.system.stats[found[1]].value) === max) {
        card.classList.remove("is-dead");
        card.classList.add("is-bloodied");
      }
      // a card may show words in place of the figure, to keep it from the players
      const figure = /^\d+$/.test(value.textContent.trim());
      if (max && figure) value.dataset.ffgMax = `/${max}`;
      else delete value.dataset.ffgMax;
      row.classList.toggle("ffg-over", max > 0 && figure && Number(value.textContent) > max);
    }
  }
}

/** The strip under the menu: what is left of the turn, and the one button that moves it on. */
function drawStrip() {
  const menu = document.getElementById("ib-action-menu");
  if (!menu) return;
  const old = menu.querySelector(":scope > .ffg-ah-strip");
  const actor = window.StylishAction?.currentActor ?? null;
  const combat = activeCombat();
  if (!combat || !isPerson(actor) || !combat.combatants.some((c) => c.actor?.uuid === actor.uuid)) return old?.remove();
  const { own, counted, state: last, granted } = turnView(actor);
  const slot = slotChoice(actor, combat);
  // the record of the last turn stays until the next one starts: whoever may claim now has a whole turn to come
  const state = slot === "claim" && !own ? { actionUsed: false, actionConverted: false, maneuversUsed: 0, extraManeuvers: 0 } : last;
  const capacity = CharacterPilot.capacity(actor, state);
  const left = Math.max(0, capacity - state.maneuversUsed);
  const pip = (on, kind) => `<i class="ffg-ah-pip ${kind}${on ? " on" : ""}"></i>`;
  const turn = counted
    ? `<span class="ffg-ah-count" aria-label="${escapeHTML(`${pilotText("Action")}: ${pilotText(state.actionUsed ? "Used" : "Available")}`)}"><small>${loc("SWFFG.Pilot.Action")}</small>${pip(!state.actionUsed, "action")}</span>
       <span class="ffg-ah-count" aria-label="${escapeHTML(`${pilotText("Maneuvers")}: ${left + granted}`)}"><small>${loc("SWFFG.Pilot.Maneuvers")}</small>${pip(true, "maneuver").repeat(left)}${pip(false, "maneuver").repeat(Math.min(capacity, state.maneuversUsed))}${pip(true, "granted").repeat(Math.min(5, granted))}</span>`
    : "";
  const button = own
    ? `<button type="button" data-ffg-turn="end-turn">${loc("SWFFG.Pilot.Turn.End")}</button>`
    : slot === "claim"
      ? `<button type="button" data-ffg-turn="claim">${loc("SWFFG.Notifications.Combat.Claim.Claim")}</button>`
      : `<em>${loc(`${L}.Waiting`)}</em>`;
  const html = `${turn}${button}`;
  // drawing it again for nothing would wake the observer that calls this
  if (old?._ffgHtml === html && old._ffgActor === actor.uuid && old.classList.contains("own") === own) return;
  const strip = document.createElement("div");
  strip.className = `ffg-ah-strip${own ? " own" : ""}`;
  strip.innerHTML = html;
  strip._ffgHtml = html;
  strip._ffgActor = actor.uuid;
  strip.querySelector("[data-ffg-turn]")?.addEventListener("click", (event) => {
    event.stopPropagation();
    guarded(() => CharacterPilot.act(actor, event.currentTarget.dataset.ffgTurn));
  });
  if (old) old.replaceWith(strip);
  else menu.append(strip);
}

/* -------------------------------------------- */
/*  The row along the bottom                    */
/* -------------------------------------------- */

const MODULE_PLACE = { bottom: 50, left: 10 };
const MENU_PLACE = { offsetX: 388, highest: 160 };
/** Room kept at the left for the players list and the destiny points. */
const LEFT_COLUMN = 230;
/** Cards shrink to at most this much of their size to stay in one row; past it they wrap upwards. */
const SMALLEST_FIT = 0.6;
/** Cards give up width before the row is made smaller; under NARROW they drop the bars' names and part of the picture. */
const CARD = { widest: 300, narrow: 250, least: 200 };

/** What this user moved: kept by the module per world, in older versions for all worlds together. */
function ownPositions() {
  try {
    return game.settings.get(HUD_ID, "worldPersonal")?.[game.world.id]?.clientPositions ?? game.settings.get(HUD_ID, "clientPositions") ?? {};
  } catch (err) {
    return {};
  }
}

/** Where the module puts the cards by itself: also what its settings window writes down when it saves or resets. */
function isModulePlace(pos) {
  if (!pos || !Object.keys(pos).length) return true;
  return (pos.unit ?? "px") === "px" && pos.top == null && pos.right == null && Number(pos.left) === MODULE_PLACE.left && Number(pos.bottom) === MODULE_PLACE.bottom;
}

/** The same for the action menu: beside the sidebar, just above the hotbar (how high depends on the hotbar). */
function isModuleMenuPlace(pos) {
  if (!pos || !Object.keys(pos).length) return true;
  // its older default, still written into a new world's settings and read by the module as "no place chosen"
  if (pos.anchorX == null && Number(pos.left) === 1200 && Number(pos.top) === 800) return true;
  return pos.anchorX === "right" && pos.anchorY === "bottom" && Math.round(pos.offsetX) === MENU_PLACE.offsetX && Number(pos.offsetY) <= MENU_PLACE.highest;
}

const sized = (value) => value != null && Number(value) !== 1;

/** Forget where the cards and the action menu were moved to and their size: this user's own and, for a GM, the world's. */
async function resetPlace() {
  const store = game.settings.get(HUD_ID, "worldPersonal") ?? {};
  const { sound, ...positions } = foundry.utils.deepClone(ownPositions());
  if (positions.global) for (const key of ["pos", "scale"]) delete positions.global[key];
  for (const key of ["actionMenuPos", "actionMenuScale"]) delete positions[key];
  await game.settings.set(HUD_ID, "worldPersonal", { ...store, [game.world.id]: { ...store[game.world.id], clientPositions: positions } });
  if (game.user.isGM) {
    const config = foundry.utils.deepClone(game.settings.get(HUD_ID, "configuration"));
    if (!isModulePlace(config.globalPos) || !isModuleMenuPlace(config.actionMenuPos) || sized(config.globalScale) || sized(config.actionMenuScale)) {
      config.globalPos = { ...MODULE_PLACE, unit: "px" };
      config.globalScale = config.actionMenuScale = 1;
      delete config.actionMenuPos;
      await game.settings.set(HUD_ID, "configuration", config);
    }
  }
}

/** Whether a place of the cards is ours to put back: the row of the Datapad theme. */
function placeIsOurs() {
  const config = game.settings.get(HUD_ID, "configuration") ?? {};
  return config.theme === THEME && (config.layoutMode ?? "stack") === "stack" && !document.querySelector("#ib-hud-layer.sah-mirrored");
}

/** Put the HUD back and have the module draw it there. */
async function resetHud() {
  await resetPlace();
  const hud = window.stylishActionHUD;
  hud?.layoutManager?.toggleEditMode?.(false);
  hud?.refresh?.();
  window.StylishAction?.refresh?.();
  ui.notifications.info(game.i18n.localize(`${L}.PlaceReset`));
}

/** Configure Settings: the way back for a HUD that was dragged somewhere it cannot be reached. */
class ResetHudPlace extends foundry.applications.api.ApplicationV2 {
  async render() {
    await guarded(resetHud);
    return this;
  }
}

/**
 * Two small buttons over the cards, for every player: Move opens the module's own layout editor, Reset puts everything
 * back. They stand on #interface, beside the module's layer, and show up when the pointer is on the cards - or on the
 * action menu, when nobody has a card.
 */
function drawPlaceButtons() {
  const frame = document.getElementById("interface");
  const cards = document.getElementById("ib-hud-layer");
  const layer = cards?.offsetWidth && cards.offsetHeight ? cards : document.getElementById("ib-action-root");
  let box = document.getElementById("ffg-ah-place");
  const config = game.settings.get(HUD_ID, "configuration") ?? {};
  const rect = layer?.getBoundingClientRect();
  if (!frame || !rect?.width || !rect.height || document.getElementById("ib-layout-control") || cards?.matches(".edit-mode, .overlay-mode") || config.theme !== THEME) return box?.remove();
  if (!box) {
    box = document.createElement("div");
    box.id = "ffg-ah-place";
    for (const [action, icon, key] of [["move", "fa-solid fa-up-down-left-right", "Move"], ["reset", "fa-solid fa-rotate-left", "ResetPlace"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.place = action;
      button.dataset.tooltip = game.i18n.localize(`${L}.${key}Hint`);
      button.innerHTML = `<i class="${icon}"></i> ${escapeHTML(game.i18n.localize(`${L}.${key}`))}`;
      button.addEventListener("click", () => guarded(async () => {
        if (action === "reset") await resetHud();
        else window.stylishActionHUD.toggleEditMode(true);
        touchUp();
      }));
      box.append(button);
    }
    frame.append(box);
  }
  const own = ownPositions();
  const world = game.user.isGM ? config : {};
  const moved =
    !isModulePlace(own.global?.pos ?? world.globalPos) || !isModuleMenuPlace(own.actionMenuPos ?? world.actionMenuPos) ||
    sized(own.global?.scale ?? world.globalScale) || sized(own.actionMenuScale ?? world.actionMenuScale);
  box.querySelector("[data-place=move]").hidden = !game.user.isGM && !!config.layoutLocked;
  box.querySelector("[data-place=reset]").hidden = !moved || !placeIsOurs();
  // over the cards, or under them where they stand at the top of the screen
  // (the action menu's name plate stands out over its own box)
  const top = Math.min(rect.top, layer.querySelector(".ib-identity-header")?.getBoundingClientRect().top ?? rect.top);
  const above = top > 40;
  box.style.left = `${Math.round(Math.max(4, Math.min(rect.left, window.innerWidth - 220)))}px`;
  box.style.top = above ? "auto" : `${Math.round(rect.bottom + 2)}px`;
  box.style.bottom = above ? `${Math.round(window.innerHeight - top + 2)}px` : "auto";
  if (!layer._ffgPlace) {
    layer._ffgPlace = true;
    layer.addEventListener("pointerenter", () => {
      drawPlaceButtons(); // where it stands now
      document.getElementById("ffg-ah-place")?.classList.add("shown");
    });
    layer.addEventListener("pointerleave", () => setTimeout(() => document.getElementById("ffg-ah-place")?.classList.remove("shown"), 1200));
  }
}

/** A Reset button beside Save and Cancel in the module's layout editor, which has none. */
function addResetButton() {
  const cancel = document.getElementById("ib-cancel-layout");
  if (!cancel || document.getElementById("ffg-ah-reset-layout")) return;
  if (!placeIsOurs()) return;
  const button = document.createElement("button");
  button.type = "button";
  button.id = "ffg-ah-reset-layout";
  button.style.textTransform = "uppercase";
  button.title = game.i18n.localize(`${L}.ResetPlaceHint`);
  button.innerHTML = `<i class="fas fa-undo"></i> ${game.i18n.localize(`${L}.ResetPlace`)}`;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    button.disabled = true;
    guarded(resetHud).finally(() => (button.disabled = false));
  });
  cancel.after(button);
}

/** What the module holds while the row is dragged or resized: it measures the row, which must not change under it. */
const HELD = ".is-party-dragging, .is-party-resizing, .ui-draggable-dragging";

/**
 * The module puts its cards in a column at the bottom left, over the players list and the destiny points. With the
 * Datapad theme they stand in a row wherever they are: above the hotbar while nobody chose a place, else where the GM
 * or the user put them (the module's own dragging, resizing and saving, which go by the row as it is drawn). The action
 * menu stands above the row where the two would meet.
 *
 * The place is written on #interface, not on the module's elements, which it draws anew: a new layer is born in place.
 */
function placeRow() {
  const frame = document.getElementById("interface");
  const layer = document.getElementById("ib-hud-layer");
  if (!frame || layer?.matches(HELD)) return;
  const config = game.settings.get(HUD_ID, "configuration") ?? {};
  const own = ownPositions();
  const inRow = config.theme === THEME && (config.layoutMode ?? "stack") === "stack" && !layer?.matches(".sah-mirrored, .overlay-mode");
  const centered = inRow && isModulePlace(own.global?.pos ?? config.globalPos);
  frame.classList.toggle("ffg-ah-row", inRow);
  frame.classList.toggle("ffg-ah-centered", centered);
  if (!inRow || !layer) return void frame.classList.remove("ffg-ah-raised", "ffg-ah-narrow");
  // moved or resized in the layout editor and not saved yet: as the user left it
  if (layer.matches(".was-dragged, .was-resized")) return;

  const bar = document.getElementById("hotbar")?.getBoundingClientRect();
  const barShown = !!bar?.height && bar.top > window.innerHeight / 2;
  const middle = barShown ? bar.left + bar.width / 2 : window.innerWidth / 2;
  const bottom = barShown ? window.innerHeight - bar.top + 10 : 16;
  // the sidebar, or the chat box where it stands beside a closed sidebar or another tab
  const edges = ["#sidebar", "#chat-notifications #chat-message"].map((path) => document.querySelector(path)?.getBoundingClientRect()).filter((rect) => rect?.width);
  const right = Math.min(window.innerWidth, ...edges.map((rect) => rect.left)) - 10;
  const room = Math.max(260, right - LEFT_COLUMN);

  const number = (name) => Number.parseFloat(layer.style.getPropertyValue(name));
  const scale = number("--global-scale") || 1;
  // A size somebody chose must not change the shape of the row, or it would jump once it is saved: cards are fitted as
  // if it were 1, and a row made too large for the screen wraps. The row above the hotbar is fitted to its room.
  const fitted = centered ? scale : number("--hud-auto-scale") || scale;
  const gap = number("--hud-gap") || 0;
  const set = (name, value) => frame.style.setProperty(`--ffg-ah-${name}`, value);
  const cards = [...layer.querySelectorAll(":scope > .ib-card")].filter((card) => card.offsetWidth);
  const each = Math.floor((room / fitted - gap * (cards.length - 1)) / Math.max(1, cards.length));
  const width = Math.max(CARD.least, Math.min(CARD.widest, each));
  set("card", `${width}px`);
  frame.classList.toggle("ffg-ah-narrow", width < CARD.narrow);
  // measured, since a card may have a width or a scale of its own
  const wide = fitted * (cards.reduce((sum, card) => sum + card.offsetWidth, 0) + gap * Math.max(0, cards.length - 1));
  // a crowd too large for one readable row makes two
  const fit = wide <= room ? 1 : room / wide >= SMALLEST_FIT ? (room - 2) / wide : 0.8;
  set("fit", fit.toFixed(3));
  // the crowd's two rows keep their shape wherever they are put
  const most = centered ? room : Math.min(right + 10, fit === 0.8 ? (room * scale) / fitted : right + 10);
  set("room", `${Math.ceil(most / (scale * fit))}px`);
  // in the middle, or as near to it as the row has room
  const half = Math.min(wide, room) / 2;
  const x = Math.max(LEFT_COLUMN + half, Math.min(middle, right - half));
  set("x", `${Math.round(x)}px`);
  set("bottom", `${Math.round(bottom)}px`);

  // a place saved for fewer cards or on a larger screen: pushed back onto this one
  set("dx", "0px");
  set("dy", "0px");
  let row = layer.getBoundingClientRect();
  if (centered && layer.classList.contains("edit-mode")) {
    // the editor starts from the module's corner: start from where the row stood instead
    layer.style.left = `${Math.round(x - row.width / 2)}px`;
    layer.style.bottom = `${Math.round(bottom)}px`;
  } else if (!centered && row.width) {
    set("dx", `${Math.round(Math.max(-row.left, Math.min(0, right + 10 - row.right)))}px`);
    set("dy", `${Math.round(Math.max(-row.top, Math.min(0, window.innerHeight - row.bottom)))}px`);
  }
  row = layer.getBoundingClientRect();

  // the action menu: above the row, unless it stands clear of it or was given a place
  const menu = document.getElementById("ib-action-root")?.getBoundingClientRect();
  const meets = !!cards.length && (!menu?.width || (menu.left < row.right + 8 && menu.right > row.left - 8));
  const below = centered || row.top > window.innerHeight / 2;
  set("menu", `${Math.round((centered ? bottom + row.height : window.innerHeight - row.top) + 24)}px`);
  frame.classList.toggle("ffg-ah-raised", meets && below && isModuleMenuPlace(own.actionMenuPos ?? config.actionMenuPos));
}

let queued = false;
function touchUp() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    try {
      watch();
      fixTurn();
      drawThresholds();
      drawStrip();
      placeRow();
      drawPlaceButtons();
    } catch (err) {
      CONFIG.logger?.warn?.("Action HUD: could not bring the turn up to date", err);
    }
  }, 30);
}

const watched = new WeakSet();
const ROOTS = ["ib-hud-layer", "ib-action-root"];
/**
 * The module announces no redraw, so its two containers are watched for one. A full refresh puts new containers in
 * place of the old, so what holds them is watched as well (its own children only).
 */
function watch() {
  for (const parent of [document.getElementById("interface"), document.body]) {
    if (!parent || watched.has(parent)) continue;
    watched.add(parent);
    new MutationObserver((records) => {
      const added = records.flatMap((record) => [...record.addedNodes].map((node) => node.id));
      if (added.some((id) => ROOTS.includes(id))) touchUp();
      if (added.includes("ib-layout-control")) addResetButton();
      // the editor opened or closed
      if (records.some((record) => [...record.addedNodes, ...record.removedNodes].some((node) => node.id === "ib-layout-control"))) touchUp();
    }).observe(parent, { childList: true });
  }
  for (const id of ROOTS) {
    const element = document.getElementById(id);
    if (!element || watched.has(element)) continue;
    watched.add(element);
    new MutationObserver(touchUp).observe(element, { childList: true, subtree: true });
  }
}

/** The End Turn button on a card: the module refuses it to whoever claimed a slot somebody else rolled. */
function onEndTurn(event) {
  const card = event.target.closest?.(".ib-end-turn-btn")?.closest(".ib-card");
  const combat = card ? activeCombat() : null;
  if (!combat || !usesSlots(combat)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const acting = currentCombatant(combat);
  if (!acting?.actor || (!game.user.isGM && !acting.actor.isOwner)) return ui.notifications.warn(game.i18n.localize("SWFFG.Pilot.Errors.NotYourTurn"));
  guarded(() => combat.nextTurn());
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

const themeData = () => ({
  label: `${L}.Theme`,
  defaults: { scale: 1, barsX: 0, barsY: 0, nameX: 0, nameY: 0, nameZ: 5, dotsX: 0, dotsY: 0, conditionsZ: 5, barsZ: 5, dotsZ: 5, numbersZ: 5, badgesZ: 150, format: "box" },
  sounds: { click: "", hover: "" },
});

/** Call at init, before anything is awaited: the module's own init may follow at once. */
export function registerStylishActionHud() {
  const module = game.modules.get(HUD_ID);
  if (!module?.active) return;

  // Not in system.json: those styles sit in a layer under the modules', and a theme has to outrank its module.
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = foundry.utils.getRoute("systems/starwarsffg/styles/ffg-action-hud.css");
  document.head.append(link);

  game.settings.registerMenu("starwarsffg", "resetActionHud", {
    name: `${L}.Menu.Name`,
    label: `${L}.Menu.Label`,
    hint: `${L}.Menu.Hint`,
    icon: "fa-solid fa-rotate-left",
    type: ResetHudPlace,
    restricted: false,
  });

  Hooks.on(`${HUD_ID}.registerThemes`, (themes) => {
    if (themes) themes[THEME] = themeData();
  });
  Hooks.on(`${HUD_ID}.registerSystemAdapters`, (registry) => {
    const Base = module.api?.BaseSystemAdapter;
    if (!Base) return CONFIG.logger?.warn?.("Action HUD: this version of the module offers no adapter to build on");
    registry.registerSystemAdapter("starwarsffg", adapterClass(Base), { source: "starwarsffg", priority: 10 });
  });
  // when the module's init was first after all
  Hooks.once("setup", () => {
    if (!module.api?.getThemes?.()?.[THEME]) module.api?.registerTheme?.(THEME, themeData());
  });

  Hooks.once("ready", () => {
    document.addEventListener("click", onEndTurn, { capture: true });
    for (const hook of ["updateCombat", "deleteCombat", "combatStart", "createCombatant", "deleteCombatant", "updateActor", "controlToken", "canvasReady", `${HUD_ID}.modifyActionMenuCategories`]) Hooks.on(hook, touchUp);
    // a player's own place is a setting of their browser
    Hooks.on("clientSettingChanged", (key) => {
      if (String(key).startsWith(`${HUD_ID}.`)) setTimeout(touchUp, 300);
    });
    Hooks.on("updateSetting", (setting) => {
      if (String(setting.key).startsWith(`${HUD_ID}.`)) setTimeout(touchUp, 300);
    });
    // what the row stands on may move: the window, the hotbar, the sidebar (which slides)
    window.addEventListener("resize", touchUp);
    Hooks.on("renderHotbar", touchUp);
    for (const hook of ["collapseSidebar", "changeSidebarTab"]) Hooks.on(hook, () => [50, 300, 600].forEach((delay) => setTimeout(touchUp, delay)));
    const resized = new ResizeObserver(touchUp);
    for (const id of ["hotbar", "sidebar", "sidebar-content"]) {
      const element = document.getElementById(id);
      if (element) resized.observe(element);
    }
    document.getElementById("sidebar")?.addEventListener("transitionend", touchUp);
    touchUp();
    setTimeout(touchUp, 1500);
    // after the module has read, or written, its first settings
    setTimeout(() => fillEmptyCards().catch((err) => CONFIG.logger?.warn?.("Action HUD: could not fill the empty cards", err)), 2500);
  });
}
