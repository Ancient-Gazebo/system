/**
 * What the NPC Generator's Randomize panel rolls from: how strong an NPC of each type is, what each role is
 * good at and carries, and what the add-ons laid over a role change.
 *
 * The figures and most of the role tables come from upstream's NPC generator (StarWarsFFG 2.1.0). Each POWER
 * table holds the published adversaries (creatures left out) at the 10th, 20th ... 90th percentile: power 1
 * reads the 10th, power 3 the median, power 5 the 90th, and every roll may land a step to either side.
 *
 * Skills are written with the OggDude names and looked up in the active skill list (systemSkillKey), since a
 * custom list can name them otherwise ("Ranged-Light"). "A|B" is the first of the two the list has. Item
 * tags are the ones the OggDude importer writes.
 */

export const POWER_LEVELS = 5;

export const POWER = {
  minion: {
    characteristics: [
      [2, 2, 1, 1, 1, 1],
      [2, 2, 2, 1, 1, 1],
      [2, 2, 2, 2, 1, 1],
      [3, 2, 2, 2, 2, 1],
      [3, 2, 2, 2, 2, 1],
      [3, 2, 2, 2, 2, 1],
      [3, 3, 2, 2, 2, 2],
      [3, 3, 2, 2, 2, 2],
      [3, 3, 3, 2, 2, 2],
    ],
    skills: [2, 2, 3, 3, 4, 4, 4, 5, 5],
    wounds: [3, 4, 5, 5, 5, 5, 5, 5, 6],
    force: [1, 1, 1, 1, 1, 1, 1, 1, 1],
  },
  rival: {
    characteristics: [
      [3, 2, 1, 1, 1, 1],
      [3, 2, 2, 2, 1, 1],
      [3, 3, 2, 2, 2, 1],
      [3, 3, 2, 2, 2, 1],
      [3, 3, 2, 2, 2, 2],
      [3, 3, 3, 2, 2, 2],
      [4, 3, 3, 2, 2, 2],
      [4, 3, 3, 2, 2, 2],
      [4, 3, 3, 3, 2, 2],
    ],
    skills: [3, 4, 4, 5, 5, 6, 7, 7, 8],
    ranks: [
      [2, 1, 1, 1, 1, 1, 1, 1],
      [2, 2, 1, 1, 1, 1, 1, 1],
      [2, 2, 2, 2, 1, 1, 1, 1],
      [3, 2, 2, 2, 2, 1, 1, 1],
      [3, 2, 2, 2, 2, 2, 2, 2],
      [3, 3, 2, 2, 2, 2, 2, 2],
      [3, 3, 2, 2, 2, 2, 2, 2],
      [3, 3, 3, 2, 2, 2, 2, 2],
      [4, 3, 3, 3, 2, 2, 2, 2],
    ],
    wounds: [10, 10, 12, 12, 12, 13, 14, 15, 16],
    talents: [0, 0, 0, 0, 0, 1, 1, 2, 3],
    adversary: [0, 0, 0, 0, 0, 0, 0, 1, 1],
    talentTier: [1, 2],
    talentRank: 2,
    // ours: upstream leaves an NPC's Force rating to the GM
    force: [1, 1, 1, 1, 1, 2, 2, 2, 2],
  },
  nemesis: {
    characteristics: [
      [3, 3, 3, 2, 2, 1],
      [4, 3, 3, 2, 2, 2],
      [4, 3, 3, 3, 2, 2],
      [4, 3, 3, 3, 2, 2],
      [4, 4, 3, 3, 2, 2],
      [4, 4, 3, 3, 3, 2],
      [4, 4, 3, 3, 3, 2],
      [5, 4, 4, 3, 3, 2],
      [5, 4, 4, 4, 3, 3],
    ],
    skills: [7, 8, 8, 9, 10, 11, 11, 12, 14],
    ranks: [
      [3, 3, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1],
      [3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1],
      [3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1],
      [4, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2],
      [4, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2],
      [4, 4, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 2],
      [4, 4, 4, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2],
      [4, 4, 4, 4, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2],
      [5, 4, 4, 4, 4, 3, 3, 3, 3, 3, 3, 3, 3, 2],
    ],
    wounds: [12, 13, 14, 15, 16, 16, 17, 18, 20],
    strain: [12, 13, 14, 15, 15, 16, 17, 18, 20],
    talents: [1, 2, 2, 3, 4, 5, 6, 8, 13],
    adversary: [0, 1, 1, 1, 2, 2, 2, 2, 3],
    talentTier: [2, 4],
    talentRank: 4,
    force: [1, 2, 2, 2, 3, 3, 3, 4, 5],
  },
};

/** The rarest gear at power 1 and at power 5 (before add-ons), and the lowest power that carries restricted gear. */
export const RARITY = [4, 9];
export const RESTRICTED_FROM = 3;

/** Skills any NPC may pick up beside its role's, with how much they are wanted; the rest of the list gets OTHER_SKILL. */
export const COMMON_SKILLS = {
  "Athletics": 0.7, "Brawl": 0.6, "Cool": 0.7, "Coordination": 0.5, "Discipline": 0.7, "Perception": 0.8,
  "Resilience": 0.6, "Streetwise": 0.5, "Vigilance": 0.8,
};
export const OTHER_SKILL = 0.1;

/** Talents any NPC may have, beside its role's. */
export const COMMON_TALENTS = ["Toughened", "Grit", "Durable", "Second Wind", "Quick Draw", "Dodge", "Rapid Reaction"];

/** Tags that rule an item out as a random pick: things nobody is simply carrying. */
export const NEVER = ["riding beasts", "trainable beasts", "droids", "vehicle", "award/medal"];
/** Armour and gear for beasts, which the data set tags like a person's, and drugs by the hundred doses. */
export const NEVER_NAMED = /\bbeast armou?r\b|\briding tack\b|\bsaddle\b|\bmegafauna\b|\bhauling harness\b|\bveterinary\b|\(\d{3,} doses\)/i;
/** Kit heavier than this is a crate, a case of a hundred doses or a piece of furniture. */
export const KIT_MAX_ENCUMBRANCE = 4;

/** Explosives and mines share the pistols' skill, so a carried weapon must be none of them. */
const EXPLOSIVE = ["grenade", "explosives/other", "mine"];

/**
 * A gear slot:
 *   type     weapon / armour / gear
 *   skill    a weapon's skill; "combat" is the NPC's best combat skill that is carried (never Gunnery)
 *   needs    the item must have one of these tags (or "range:Long")
 *   avoid    the item must have none of these
 *   odds     { tag: how many times as likely }
 *   chance   how often the slot is filled at all
 *   count    [min, max] different items; qty: [min, max] of each
 *   anyRarity  the power level's rarity cap does not apply
 */
const weapon = (skill, odds = {}, extra = {}) => ({ type: "weapon", skill, avoid: EXPLOSIVE, odds, ...extra });
const sidearm = (chance) => weapon("Ranged: Light", { "pistol": 3, "blaster pistol": 3, "holdout blaster": 3 }, { chance });
const grenades = (chance) => ({ type: "weapon", needs: ["grenade"], chance, qty: [1, 2] });
const LIGHT = { type: "armour", odds: { "light": 3, "heavy": 0.2 } };
const COMBAT = { type: "armour", odds: { "hard": 3, "full body": 3 } };
/** Kit is only drawn from the tags it names: anything else in the gear list has nothing to do with the role. */
const kit = (tags, count) => ({ type: "gear", needs: Object.keys(tags), odds: tags, count });

export const ROLES = {
  soldier: {
    characteristics: { Brawn: 2, Agility: 3, Willpower: 1 },
    skills: { "Ranged: Heavy": 5, "Athletics": 2, "Resilience": 2, "Vigilance": 2, "Ranged: Light": 1, "Brawl": 1, "Knowledge: Warfare": 1 },
    talents: ["Toughened", "Point Blank", "Second Wind", "Durable", "Brace"],
    gear: {
      primary: weapon("combat", { "rifle": 3, "blaster rifle": 3, "carbine": 3, "blaster carbine": 3 }),
      sidearm: sidearm(0.4),
      explosive: grenades(0.3),
      armour: COMBAT,
      kit: kit({ "communications": 2, "survival": 1, "reloads/ammo": 3, "medical": 1 }, [0, 2]),
    },
  },
  sniper: {
    characteristics: { Agility: 3, Cunning: 2, Willpower: 1 },
    skills: { "Ranged: Heavy": 5, "Perception": 3, "Stealth": 3, "Vigilance": 2, "Survival": 1, "Cool": 1 },
    talents: ["Sniper Shot", "True Aim", "Deadly Accuracy", "Brace", "Stalker", "Precise Aim"],
    gear: {
      primary: weapon("combat", { "rifle": 3, "range:Extreme": 3 }, { needs: ["range:Long", "range:Extreme"] }),
      sidearm: sidearm(0.6),
      armour: LIGHT,
      kit: kit({ "detection/surveillance devices": 3, "survival": 1 }, [1, 2]),
    },
  },
  brute: {
    characteristics: { Brawn: 4, Willpower: 1 },
    skills: { "Melee": 4, "Brawl": 3, "Coercion": 2, "Resilience": 2, "Athletics": 2 },
    talents: ["Toughened", "Durable", "Feral Strength", "Knockdown", "Grit", "Enduring"],
    gear: {
      primary: weapon("combat", { "bludgeoning melee": 3, "powered melee": 3, "cutting edge melee": 3 }),
      armour: { ...COMBAT, odds: { "heavy": 3, "hard": 3 } },
      kit: kit({ "drugs and consumables": 1 }, [0, 1]),
    },
  },
  medic: {
    characteristics: { Intellect: 3, Willpower: 1, Cunning: 1 },
    skills: { "Medicine": 5, "Knowledge: Education|Knowledge: Science": 2, "Cool": 2, "Ranged: Light": 2, "Vigilance": 1, "Perception": 1 },
    talents: ["Surgeon", "Stim Application", "Bacta Specialist", "Natural Doctor", "Grit"],
    gear: {
      primary: weapon("combat", { "pistol": 3, "blaster pistol": 3 }),
      armour: { ...LIGHT, chance: 0.6 },
      kit: kit({ "medical": 4, "drugs and consumables": 1, "antidotes": 1 }, [2, 3]),
    },
  },
  slicer: {
    characteristics: { Intellect: 4, Cunning: 1 },
    skills: { "Computers|Computers: Hacking": 5, "Computers: Sysops": 4, "Skulduggery": 2, "Mechanics": 2, "Ranged: Light": 2, "Streetwise": 1, "Deception": 1 },
    talents: ["Codebreaker", "Bypass Security", "Defensive Slicing", "Technical Aptitude", "Grit"],
    gear: {
      primary: weapon("combat", { "holdout blaster": 3, "blaster pistol": 3 }),
      armour: { ...LIGHT, chance: 0.4 },
      kit: kit({ "slicing tools": 4, "security/espionage": 1, "tools/electronics": 1 }, [1, 3]),
    },
  },
  pilot: {
    characteristics: { Agility: 3, Intellect: 1, Cunning: 1 },
    skills: { "Piloting: Space": 5, "Piloting: Planetary": 4, "Gunnery": 3, "Astrogation": 2, "Ranged: Light": 2, "Mechanics": 1, "Cool": 1 },
    talents: ["Full Throttle", "Skilled Jockey", "Galaxy Mapper", "Grit"],
    // gunnery is the pilot's combat skill, but not what they carry
    gear: {
      primary: weapon("Ranged: Light", { "blaster pistol": 3 }),
      armour: { ...LIGHT, chance: 0.5 },
      kit: kit({ "communications": 2, "tools/electronics": 1 }, [0, 2]),
    },
    callsigns: true,
  },
  officer: {
    characteristics: { Presence: 3, Willpower: 2, Intellect: 1 },
    skills: { "Leadership": 5, "Knowledge: Warfare": 3, "Discipline": 3, "Cool": 2, "Coercion": 2, "Ranged: Light": 2, "Vigilance": 1 },
    talents: ["Commanding Presence", "Field Commander", "Confidence", "Inspiring Rhetoric"],
    gear: {
      primary: weapon("Ranged: Light", { "blaster pistol": 3 }),
      armour: { ...LIGHT, chance: 0.5 },
      kit: kit({ "communications": 1, "uniforms and accessories": 3 }, [1, 2]),
    },
  },
  scout: {
    characteristics: { Agility: 2, Cunning: 2, Willpower: 1, Brawn: 1 },
    skills: { "Survival": 5, "Perception": 3, "Stealth": 3, "Athletics": 2, "Ranged: Heavy": 2, "Knowledge: Outer Rim|Knowledge: Society": 1, "Vigilance": 1 },
    talents: ["Expert Tracker", "Stalker", "Forager", "Outdoorsman", "Rapid Recovery"],
    gear: {
      primary: weapon("combat", { "rifle": 3, "carbine": 3 }),
      armour: { type: "armour", odds: { "light": 3, "resistant": 3, "heavy": 0.2 } },
      kit: kit({ "survival": 2, "detection/surveillance devices": 2, "communications": 1 }, [1, 3]),
    },
  },
  assassin: {
    characteristics: { Agility: 3, Cunning: 3 },
    skills: { "Stealth": 5, "Ranged: Light": 3, "Melee": 3, "Skulduggery": 3, "Deception": 2, "Perception": 1, "Coordination": 1 },
    talents: ["Lethal Blows", "Precise Aim", "Targeted Blow", "Stalker", "Dodge", "Sniper Shot"],
    gear: {
      primary: weapon("Ranged: Light", { "holdout blaster": 3, "blaster pistol": 3 }),
      blade: weapon("Melee", {}, { needs: ["cutting edge melee"], chance: 0.6 }),
      armour: { ...LIGHT, chance: 0.7 },
      kit: kit({ "poisons": 3, "security/espionage": 2 }, [1, 2]),
    },
  },
  face: {
    characteristics: { Presence: 3, Cunning: 2 },
    skills: { "Charm": 5, "Deception": 4, "Negotiation": 3, "Cool": 2, "Streetwise": 2, "Ranged: Light": 1 },
    talents: ["Kill with Kindness", "Smooth Talker", "Convincing Demeanor", "Inspiring Rhetoric"],
    gear: {
      primary: weapon("Ranged: Light", { "holdout blaster": 5, "blaster pistol": 2 }),
      armour: { ...LIGHT, chance: 0.3 },
      kit: kit({ "luxury items": 3, "communications": 1, "entertainment": 2 }, [1, 2]),
    },
  },
  mechanic: {
    characteristics: { Intellect: 3, Brawn: 1 },
    skills: { "Mechanics": 5, "Computers|Computers: Sysops": 2, "Ranged: Light": 2, "Piloting: Planetary": 1, "Perception": 1, "Brawl": 1 },
    talents: ["Gearhead", "Fine Tuning", "Redundant Systems", "Tinkerer", "Toughened"],
    gear: {
      primary: weapon("combat", { "blaster pistol": 3, "pistol": 3 }),
      armour: { ...LIGHT, chance: 0.5 },
      kit: kit({ "tools/electronics": 1, "construction/salvage tools": 3, "remotes": 1 }, [1, 3]),
    },
  },
  bountyHunter: {
    characteristics: { Agility: 3, Brawn: 2, Cunning: 1 },
    skills: { "Ranged: Heavy": 4, "Ranged: Light": 3, "Perception": 3, "Vigilance": 2, "Streetwise": 2, "Brawl": 1, "Survival": 1, "Piloting: Planetary": 1 },
    talents: ["Quick Draw", "Point Blank", "Expert Tracker", "Toughened", "Lethal Blows", "Brace"],
    gear: {
      primary: weapon("combat", { "rifle": 3, "carbine": 3 }),
      sidearm: sidearm(0.7),
      explosive: grenades(0.3),
      armour: COMBAT,
      kit: kit({ "security/espionage": 2, "detection/surveillance devices": 2, "medical": 1 }, [1, 3]),
    },
  },
  forceAdept: {
    force: true,
    characteristics: { Willpower: 3, Presence: 2, Agility: 1 },
    skills: { "Lightsaber|Melee": 4, "Discipline": 3, "Cool": 2, "Vigilance": 2, "Knowledge: Lore": 2, "Perception": 1, "Athletics": 1 },
    talents: ["Parry", "Reflect", "Sense Danger"],
    gear: {
      // a list with a Lightsaber skill gives a lightsaber, whatever the power's rarity cap; one without, a blade
      primary: weapon("Lightsaber|Melee", { "lightsaber": 5, "lightsaber hilt": 0.05, "cutting edge melee": 3 }, { anyRarity: ["lightsaber"] }),
      armour: { ...LIGHT, chance: 0.5 },
      kit: kit({ "holocrons/ancient lore": 2, "ancient talismans": 2 }, [0, 1]),
    },
  },
};

/** Traits laid over any role. `odds` apply to every gear slot; `excludes` is the add-on it switches off. */
export const ADDONS = {
  lowTech: {
    rarity: -2,
    skills: { "Survival": 1 },
    odds: {
      "slugthrower": 4, "bow": 3, "cutting edge melee": 2, "bludgeoning melee": 2, "thrown": 2, "half body": 2, "survival": 2,
      "energy weapon": 0.15, "blaster": 0.15, "lightsaber": 0.05, "cybernetics": 0.1, "remotes": 0.2, "powered": 0.2,
      "powered melee": 0.3, "powered brawl": 0.3, "portable gunnery": 0.1,
    },
  },
  highTech: {
    rarity: 2,
    odds: {
      "cybernetics": 2, "remotes": 2, "detection/surveillance devices": 2, "sealed": 2, "powered": 2, "energy weapon": 1.5,
      "slugthrower": 0.3, "bow": 0.2,
    },
    gear: { implant: { type: "gear", needs: ["cybernetics"], chance: 0.4 } },
  },
  imperial: {
    faction: true,
    restricted: true,
    skills: { "Discipline": 1, "Knowledge: Warfare": 1 },
    odds: {
      "hard full body": 3, "blaster rifle": 2, "blaster carbine": 2, "uniforms and accessories": 2,
      "slugthrower": 0.4, "black market": 0.1, "slaver tech": 0.1,
    },
  },
  rebel: {
    faction: true,
    restricted: true,
    skills: { "Cool": 1 },
    odds: { "blaster carbine": 2, "blaster rifle": 1.5, "half body": 2, "light": 1.5, "black market": 0.4, "slaver tech": 0.1 },
  },
  underworld: {
    faction: true,
    restricted: true,
    skills: { "Streetwise": 2, "Knowledge: Underworld": 1, "Coercion": 1 },
    odds: { "black market": 3, "poisons": 2, "holdout blaster": 2, "blaster pistol": 1.5, "slaver tech": 1.5, "drugs and consumables": 1.5 },
  },
  droid: {
    droid: true,
    characteristics: { Presence: -1 },
    // medical gear stays: a medical droid carries it for others
    avoid: ["drugs and consumables", "poisons"],
    odds: { "medical": 0.3 },
    // a mechanical being cannot be Force-sensitive
    excludes: "forceSensitive",
  },
  forceSensitive: {
    force: true,
    characteristics: { Willpower: 1 },
    skills: { "Discipline": 1, "Vigilance": 1, "Lightsaber": 1 },
    talents: ["Uncanny Senses", "Sense Danger", "Parry"],
    odds: { "lightsaber": 2, "ancient talismans": 2, "holocrons/ancient lore": 2 },
    excludes: "droid",
  },
  veteran: { power: 1, talents: ["Grit", "Toughened", "Durable"], excludes: "green" },
  green: { power: -1, excludes: "veteran" },
};

/** The shapes a name can take. A shape is used only when every list it needs has entries, a group's most telling first. */
export const NAME_SHAPES = {
  minion: ["{faction} {group}", "{species} {group}", "{group}"],
  rival: ["{title} {family}", "{given} {family}"],
  nemesis: ["{given} {family}, {epithet}", "{title} {given} {family}"],
};
export const CALLSIGN_SHAPES = { rival: ["{title} {family}", "{given} \"{callsign}\" {family}"] };
export const DROID_SHAPES = {
  minion: ["{model} {group}"],
  rival: ["{model}-{digit}{letter}"],
  nemesis: ["{model}-{digit}{digit}, {epithet}"],
};
