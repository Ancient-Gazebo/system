/**
 * A weapon stat (`{value, adjusted, sources}`) as the weapon card and everything that deals damage read it:
 * the adjusted figure, else the base one.
 *
 * An `adjusted` of 0 says two different things. On a weapon as prepared (ItemFFG#prepareData, which gives the
 * stat its `sources` list) it is the result: the modifiers took everything off. On a copy that was never
 * prepared (stored data, the made-up weapon of a vehicle's ram) it is only the model's initial value.
 * @param {?{value: *, adjusted: *, sources: *}} stat
 * @returns {number}
 */
export function shownStat(stat) {
  const adjusted = Number(stat?.adjusted) || 0;
  if (adjusted !== 0 || Array.isArray(stat?.sources)) return adjusted;
  return Number(stat?.value) || 0;
}
