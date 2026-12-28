/**
 * The kinds of change an ActiveEffect can make, core's `CONST.ACTIVE_EFFECT_CHANGE_TYPES` by name.
 * Every change list this system builds carries one as its `type`. The numeric `mode` they replaced is
 * read by core only until V16. No imports on purpose, so this is safe to pull in from anywhere.
 */
export const AE_TYPES = Object.freeze({
  CUSTOM: "custom",
  MULTIPLY: "multiply",
  ADD: "add",
  DOWNGRADE: "downgrade",
  UPGRADE: "upgrade",
  OVERRIDE: "override",
});
