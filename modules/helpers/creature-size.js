/**
 * Silhouette of people and creatures, and the speed and handling of one that is ridden (the sheet option
 * Mount, Savage Spirits p.71).
 *
 * The actor DataModels declare these for vehicles only, so they live in flags: `flags.starwarsffg.silhouette`
 * on an actor or a species, and `flags.starwarsffg.mount` (`{speed, speedMax, handling}`) on an actor. A
 * blank one is worked out: a silhouette from the species or an ability that states it, a mount's figures
 * from its characteristics.
 */
const ACTOR_TYPES = ["character", "nemesis", "rival", "minion"];

/** A stored number, or null for a blank one (`Number(null)` is 0, a real silhouette). */
function stored(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** "Jawas have a Silhouette of 0", "count as silhouette 0", "silhouette 3" in a rules text. */
function inText(text) {
  const plain = String(text ?? "").replace(/<[^>]*>/g, " ");
  const match = plain.match(/\b(?:ha(?:ve|s) (?:a )?silhouette(?: of)?|(?:count|treated|are|is)s? as silhouette)\s*(\d+)/i);
  return match ? Number(match[1]) : null;
}

export default class CreatureSize {
  /** The silhouette a species gives: the one typed on its sheet, else the one its text states. */
  static ofSpecies(item) {
    if (item?.type !== "species") return null;
    return stored(item.flags?.starwarsffg?.silhouette) ?? this.statedBySpecies(item);
  }

  /** The silhouette a species' description or abilities state, or null. */
  static statedBySpecies(item) {
    const texts = [item?.system?.description, ...Object.values(item?.system?.abilities ?? {}).map((a) => a?.system?.description ?? a?.description)];
    for (const text of texts) {
      const found = inText(text);
      if (found !== null) return found;
    }
    return null;
  }

  /** What an actor's silhouette is without one typed on its sheet: an ability named "Silhouette 3", else the species. */
  static derived(actor) {
    for (const item of actor?.items ?? []) {
      if (item.type !== "ability" && item.type !== "talent") continue;
      const match = String(item.name ?? "").match(/^\s*silhouette\s*(\d+)/i);
      if (match) return Number(match[1]);
    }
    return this.ofSpecies(actor?.items?.find?.((item) => item.type === "species"));
  }

  /** @returns {?number} the silhouette on record for a person or creature, null when nothing states one */
  static recorded(actor) {
    if (!ACTOR_TYPES.includes(actor?.type)) return null;
    return stored(actor.flags?.starwarsffg?.silhouette) ?? this.derived(actor);
  }

  /** What the actor sheets show: the typed values (null when blank) and the ones worked out. */
  static sheetData(actor) {
    if (!ACTOR_TYPES.includes(actor?.type)) return null;
    const flags = actor.flags?.starwarsffg ?? {};
    const mount = flags.mount ?? {};
    const value = (key) => Number(actor.system?.characteristics?.[key]?.value) || 0;
    const silhouette = this.recorded(actor) ?? 1;
    const autoSpeed = Math.ceil(value("Agility") / 2);
    const speedMax = stored(mount.speedMax) ?? autoSpeed;
    return {
      enabled: flags.config?.enableMount === true,
      silhouette: { typed: stored(flags.silhouette), auto: this.derived(actor) ?? 1 },
      speedMax: { typed: stored(mount.speedMax), auto: autoSpeed },
      speed: Math.clamp(stored(mount.speed) ?? 0, 0, Math.max(0, speedMax)),
      handling: { typed: stored(mount.handling), auto: value("Agility") - silhouette - value("Willpower") },
    };
  }
}
