/**
 * The Death Tracker's dots (`flags.starwarsffg.deathTracker`, three booleans; the sheet's part is
 * templates/parts/actor/ffg-death-tracker.html) and the house rule they count: The End is Nigh and Dead kill only the
 * third time either is suffered. The choices around it are helpers/last-stand.js; this file is what the sheet, the crit
 * automation and that helper share, and imports none of them.
 */
export const DEATH_TRACKER_SIZE = 3;

/** One boolean per dot. Anything missing or malformed reads as an empty dot. @returns {boolean[]} */
export function deathMarks(actor) {
  const stored = actor?.getFlag?.("starwarsffg", "deathTracker");
  return Array.from({ length: DEATH_TRACKER_SIZE }, (_, i) => Array.isArray(stored) && stored[i] === true);
}

export const deathCount = (actor) => deathMarks(actor).filter(Boolean).length;

/**
 * Fill the next empty dot.
 * @returns {Promise<{index: number, count: number, final: boolean}>} the dot (-1 when all were filled already), how many
 *   are filled now, and whether that was the last one
 */
export async function markDeath(actor) {
  const marks = deathMarks(actor);
  const index = marks.indexOf(false);
  if (index >= 0) {
    marks[index] = true;
    await actor.setFlag("starwarsffg", "deathTracker", marks);
  }
  const count = marks.filter(Boolean).length;
  return { index, count, final: count >= DEATH_TRACKER_SIZE };
}

/** Empty a dot again. */
export async function unmarkDeath(actor, index) {
  const marks = deathMarks(actor);
  if (!marks[index]) return;
  marks[index] = false;
  await actor.setFlag("starwarsffg", "deathTracker", marks);
}

/**
 * Whether helpers/last-stand.js decides what a killing injury does to this actor, so the crit automation does not
 * report the death itself: player characters, with the house rule on and a GM there to run it.
 */
export function deathIsTracked(actor) {
  if (actor?.type !== "character" || !actor.hasPlayerOwner || !game.users.activeGM) return false;
  try {
    return game.settings.get("starwarsffg", "enableLastStand");
  } catch (err) {
    return false;
  }
}
