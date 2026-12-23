/**
 * OggDude keys of stock records whose replacement was renamed rather than suffixed, so no name match can
 * find it. The importer skips them (superseded-filter.js), and Review Updates never suggests copying them to
 * the Items directory (helpers/copy-sync.js). A file of its own so both can read it without importing each other.
 */
export const RENAMED_REPLACEMENTS = [
  "WARFOR", // Warde's Foresight -> replaced by Insight (Respec)
  "IMBUE",  // Imbue -> merged into Imbue/Exhaust (Respec), so the names no longer match
];
