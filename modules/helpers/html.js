/**
 * Tiny HTML helpers for the windows that build their markup in code. No imports, so they are safe to
 * pull in from anywhere.
 */

/**
 * Core's escapeHTML, with nothing for a missing value rather than "null" or "undefined".
 * @param {*} value
 * @returns {string} the value as text that is safe to interpolate into markup or an attribute
 */
export function escapeHTML(value) {
  return foundry.utils.escapeHTML(value ?? "");
}

/**
 * @param {string} key   a localization key
 * @param {object} [data]
 * @returns {string} the localized (and formatted, when data is given) string, HTML-escaped
 */
export function loc(key, data) {
  return escapeHTML(data ? game.i18n.format(key, data) : game.i18n.localize(key));
}
