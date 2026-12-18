/**
 * Mark one key of an object inside an update for deletion. V14 has an operator for it and
 * deprecates the old `-=key` form, which V13 still needs.
 * @param {object} update - the object holding the key in the update, changed in place
 * @param {string} key
 */
export function markDeleted(update, key) {
  const ForcedDeletion = foundry.data?.operators?.ForcedDeletion;
  if (game.release.generation >= 14 && ForcedDeletion) update[key] = ForcedDeletion.create();
  else update[`-=${key}`] = null;
}

/**
 * Turn the legacy `{"-=key": null}` deletions in an update into V14's ForcedDeletion operator.
 * V14 still honours the old form but logs a deprecation for each one (removed in V16), and much of
 * the sheet / editor submit code finds deletions by their `-=` key while it builds the update, so
 * they are converted here, as the update enters Foundry (ActorFFG / ItemFFG `updateDocuments`).
 * Both shapes are handled: a nested `-=key` and the last segment of a dotted path
 * (`"system.skills.-=key"`). Only plain objects are walked; arrays and class instances are left
 * alone. The update is not changed in place: a copy is made along the paths that change.
 * @param {object} update
 * @returns {object} the update, or a copy with the deletions converted
 */
export function legacyDeletionsToOperators(update) {
  const ForcedDeletion = foundry.data?.operators?.ForcedDeletion;
  if (!(game.release?.generation >= 14) || !ForcedDeletion) return update;
  const isPlain = (value) => value !== null && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  const walk = (data) => {
    if (!isPlain(data)) return data;
    let out = null;
    for (const [key, value] of Object.entries(data)) {
      const dot = key.lastIndexOf(".");
      const last = key.slice(dot + 1);
      if (last.startsWith("-=") && value === null) {
        const plain = key.slice(0, dot + 1) + last.slice(2);
        out ??= { ...data };
        delete out[key];
        // as Foundry's own conversion does, the deletion wins over a value set for the same key
        out[plain] = ForcedDeletion.create();
        continue;
      }
      const next = walk(value);
      if (next !== value) {
        out ??= { ...data };
        out[key] = next;
      }
    }
    return out ?? data;
  };
  return walk(update);
}

/**
 * Mark every key of `stored` that `next` lacks for deletion, at any depth, so an update with
 * `next` replaces `stored` instead of merging into it. Arrays need nothing: an update replaces them.
 * @param {object} stored - the value as saved
 * @param {object} next - the incoming value, changed in place
 */
export function markRemovedKeys(stored, next) {
  const isPlain = (value) => value !== null && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  if (!isPlain(stored) || !isPlain(next)) return;
  for (const [key, value] of Object.entries(stored)) {
    if (next[key] === undefined) markDeleted(next, key);
    else markRemovedKeys(value, next[key]);
  }
}
