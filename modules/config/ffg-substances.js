/**
 * What poisons and drugs do, by name (read by helpers/substances.js). A name is compared without what stands in
 * brackets, without "Synthetic Standard" and without case. Anything not listed is read from its text.
 *
 * Poison: `difficulty` for one dose and for two or more, `upgrades`, `skill` (Resilience when left out), and what a failure does:
 * `wounds`, `strain` (neither is soaked), `stagger` / `immobilize` rounds, `ticks` (one entry a round, from the next turn),
 * `crit` (`{bonus, perThreat}`) or `critItem`, `half` thresholds, `setAside` characteristics counted as 0, `changes`, `flags`.
 * `affectsAll`: it burns rather than poisons, so droids and whoever is immune to poison are no exception.
 * `perThreat` applies whether the check fails or not (the effort of fighting it). `again`: rounds it must be resisted in turn.
 *
 * Drug: `now` at once, `during` until `lasts` ends (encounter when left out, "session", or a number of rounds), `after` when it
 * wears off. A change is `{chars | skills | all, field, value}`: dice on the skills of a characteristic, on named skills, or on all.
 */
const COMBAT = ["brawl", "melee", "lightsaber", "rangedlight", "rangedheavy", "gunnery"];

export const POISONS = {
  neurotoxin: { difficulty: [2, 3], wounds: 5, perThreat: { strain: 1 } },
  anesthetic: { difficulty: [2, 3], strain: 5, sluggish: true },
  neuroparalytic: { difficulty: [3, 3], stagger: 3, perThreat: { strain: 1 } },
  "dendriton toxin": { difficulty: [4, 4], ticks: [{ strain: 1 }, { strain: 3 }, { strain: 5 }], changes: [{ all: true, field: "setback", value: 1 }], perThreat: { strain: 1 } },
  "dioxis gas": { difficulty: [3, 4], wounds: 5, perThreat: { strain: 2 }, again: 2 },
  "raquor venom": { difficulty: [4, 4], stagger: 2, perThreat: { strain: 2 }, perDespair: { immobilize: 2 } },
  "bearsloth venom": { difficulty: [4, 4], critItem: "wrackingVenom" },
  "affide crystal": { difficulty: [4, 4], upgrades: 1, wounds: 10, crit: { bonus: 0, perThreat: 40 } },
  "cyanoxis d-570": { difficulty: [3, 3], wounds: 2, strain: 2, note: "daily" },
  sleeppack: { difficulty: [3, 3], strain: 10 },
  skirtopanol: { difficulty: [3, 3], strain: 5, perThreat: { strain: 2 }, flags: { socialWeak: ["charm", "coercion"] } },
  acid: { difficulty: [3, 3], ticks: [{ wounds: 2 }, { wounds: 2 }, { wounds: 2 }], tickPerThreat: true, affectsAll: true },
  poison: { difficulty: [2, 2], wounds: 5, perThreat: { strain: 1 } },
  "potion of wills": { difficulty: [2, 2], skill: "Discipline", zero: ["Willpower"], note: "obeys" },
  "weakening potion": { difficulty: [2, 2], half: true },
};

export const DRUGS = {
  "nannarium root": { flags: { focus: true } },
  ryll: { ryll: true, after: { session: [{ all: true, field: "setback", value: 2 }] } },
  "gunjack spice": { during: { characteristics: { Brawn: 1 } }, also: { session: [{ chars: ["Agility", "Intellect", "Cunning"], field: "upgradeDifficulty", value: 1 }] } },
  "neutron pixie": { during: { dice: [{ chars: ["Agility", "Willpower"], field: "advantage", value: 2 }] }, after: { session: [{ chars: ["Brawn", "Intellect", "Cunning"], field: "threat", value: 1 }] } },
  "frangawl force powder": { force: true, now: { conflict: 10 }, flags: { darkPips: 2 } },
  longsight: { during: { characteristics: { Willpower: 1 } }, flags: { drain: { strain: 2 } } },
  "sulfur inhaler": { species: "devaronian", now: { strain: 2 }, single: true, during: { dice: [{ chars: ["Brawn", "Agility"], field: "boost", value: 1 }] } },
  "avabush spice": { during: { dice: [{ skills: ["deception"], field: "upgradeDifficulty", value: 1 }] }, note: "lethargic" },
  "booster blue": { during: { dice: [{ chars: ["Agility", "Intellect", "Cunning"], field: "upgrades", value: 1 }] }, also: { session: [], flags: { noStrainRecovery: true } } },
  glitterstim: { during: { dice: [{ skills: ["perception", "vigilance"], field: "boost", value: 3 }] } },
  yarrock: { flags: { fearless: true }, after: { session: [{ chars: ["Willpower", "Presence"], field: "setback", value: 1 }] } },
  "death sticks": { during: { dice: [{ all: true, field: "setback", value: 1 }] } },
  impact: { during: { dice: [{ chars: ["Agility"], field: "upgrades", value: 1 }] }, after: { session: [{ chars: ["Agility", "Cunning", "Intellect"], field: "setback", value: 1 }] } },
  "muon gold": { during: { dice: [{ chars: ["Cunning", "Presence"], field: "boost", value: 1 }] } },
  "karrak spice": { lasts: "session", during: { dice: [{ all: true, field: "threat", value: 1 }], forceRating: -1 }, flags: { numbed: 3 } },
  "questioner-9": { lasts: "session", flags: { socialWeak: ["charm", "coercion", "deception", "leadership", "negotiation"] } },
  "yaladai spice": { flags: { strainLess: 3, forceDie: true } },
  "ashes of malachor": { force: true, now: { conflict: 5 }, during: { dice: [{ skills: COMBAT, field: "success", value: 1 }, { skills: COMBAT, field: "threat", value: 1 }] } },
  vutalamine: { lasts: "session", flags: { fearUpgrade: 1, farShot: 1 } },
  "draught of fire": { lasts: 1, flags: { fists: { quality: "Burn", rank: 4 }, fireproof: true } },
  "elixir of vigor": { lasts: "nextTurn", during: { characteristics: { Brawn: 1, Willpower: -1 } } },
  "healing potion": { heal: { severity: 3 } },
  stimulant: { during: { stats: { "strain.max": 5 } } },
  "happy patch": { now: { recover: 3 }, during: { dice: [{ all: true, field: "setback", value: 1 }] } },
  rush: { now: { recover: Infinity }, after: { crash: 10 } },
  sting: { painless: true, after: { strain: 4, wounds: 4 } },
  "low-fi": { lasts: 5, during: { dice: [{ all: true, field: "threat", value: 2 }] }, flags: { critRestrict: { noFreeManeuver: true } } },
  "bearsloth antivenom": { antivenom: true },
};
