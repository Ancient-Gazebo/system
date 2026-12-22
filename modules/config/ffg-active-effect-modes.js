/**
 * The numeric ActiveEffect change modes, mirrored locally.
 *
 * Core deprecated direct access to `CONST.ACTIVE_EFFECT_MODES`: it is now a Proxy
 * that logs a compatibility warning on every property read, in favour of the new
 * string change types (`CONST.ACTIVE_EFFECT_CHANGE_TYPES`, removed-support in V16).
 * Core still accepts the numeric `mode` field on effect changes and migrates it to `type` as the
 * effect is created, and this system's change definitions (the modifier helpers and ~45 statuses)
 * are written with it. So we keep the exact values and simply do not touch the deprecated global.
 * A change read back from an effect has the string `type`; compare that, never `mode`.
 *
 * Values match `CONST.ACTIVE_EFFECT_MODES` exactly (CUSTOM:0 … OVERRIDE:5). This
 * file intentionally has no imports so it is safe to pull in from anywhere.
 */
export const AE_MODES = Object.freeze({
  CUSTOM: 0,
  MULTIPLY: 1,
  ADD: 2,
  DOWNGRADE: 3,
  UPGRADE: 4,
  OVERRIDE: 5,
});
