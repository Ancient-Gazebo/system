export default class EmbeddedItemHelpers {
  // Only descend into plain objects/arrays when walking for `-=attr` keys. Live
  // Documents, DataModels and EmbeddedCollections carry parent/collection back-
  // references that form cycles; on V14 for...in reaches those internals (the
  // getData context can hold the live item Document) and the recursion overflows
  // the stack. The keys we care about only ever live in plain data anyway.
  static _isWalkable(value) {
    if (Array.isArray(value)) return true;
    if (value === null || typeof value !== "object") return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  // totally not ripped from phind telling me how to do this
  static removeKeyFromObject(obj, keyToRemove) {
    for (let key in obj) {
      if (obj.hasOwnProperty(key)) {
        if (key === keyToRemove) {
          delete obj[key];
        } else if (EmbeddedItemHelpers._isWalkable(obj[key])) {
          EmbeddedItemHelpers.removeKeyFromObject(obj[key], keyToRemove);
        }
      }
    }
  }

  // totally not ripped from phind telling me how to do this
  static findKeysIncludingStringRecursively(obj, str) {
    let keys = [];
    for (let key in obj) {
      if (obj.hasOwnProperty(key)) {
        if (key.includes(str)) {
          keys.push(key);
        }
        if (EmbeddedItemHelpers._isWalkable(obj[key])) {
          keys = keys.concat(EmbeddedItemHelpers.findKeysIncludingStringRecursively(obj[key], str));
        }
      }
    }
    return keys;
  }
}
