/**
 * OggDude break markup in stored descriptions, made readable before it is rendered.
 *
 * The importer keeps a data set's own markup and joins its lines with <br>, so a description reads
 * "text.<br><br>[P]Next paragraph.<br>[BR][B]Models Include:[b] ...". Rendered as it stands, the
 * line breaks and the [P] / [BR] tags both counted: paragraphs were three lines apart, a "Models
 * Include" line two, and how far apart depended on how the data set's file was laid out.
 *
 * Here a [P] or [BR] absorbs the line breaks and blank space written around it and becomes one
 * paragraph gap or one line break, so the result is the same whatever the layout of the source.
 * Headings ([H3]...[h3]) are blocks of their own: the line breaks written after one are dropped. More than one
 * blank line is cut to one, and bold or italic text that runs over a line break is styled line by line.
 */

const BREAK = String.raw`(?:\s|&nbsp;|<br\s*/?>)`;
const RUN = String.raw`(?:${BREAK}|</p>\s*<p(?:\s[^>]*)?>)*`;
const TAG_RE = new RegExp(`${RUN}\\[(P|BR)\\]${RUN}`, "g");
const AFTER_HEADING_RE = new RegExp(`(\\[h[1-4]\\])${BREAK}+`, "g");
const LEADING_RE = new RegExp(`^(<p(?:\\s[^>]*)?>)?${BREAK}+`);
const BLOCK_END_RE = /(?:<\/(?:h[1-6]|p|div|ul|ol|li|table|blockquote)>|\[h[1-4]\])\s*$/i;
// more than one blank line, as some older copies store (".<br><br><br>[B]Models Include")
const LONG_RUN_RE = /(?:<br\s*\/?>\s*){3,}/gi;
// [B]...[b] and [I]...[i]: the enrichers style one line of text at a time
const INLINE_RE = { B: /\[B\]([\s\S]*?)\[b\]/g, I: /\[I\]([\s\S]*?)\[i\]/g };

/**
 * Bold or italic text that runs over a line break ("[B]Age of\nRebellion[b]", "[B][P]Models Include:[b]")
 * was left as raw tags, since the enrichers style a single line. Each line gets its own pair instead.
 */
function splitInline(text, tag) {
  const open = `[${tag}]`;
  const close = `[${tag.toLowerCase()}]`;
  return text.replace(INLINE_RE[tag], (match, inner) => {
    if (!/[\r\n]|<br/i.test(inner) || /<(?!br\b)[a-z/]/i.test(inner)) return match;
    return inner.replace(/[\r\n]+/g, " ").split(/(<br\s*\/?>)/i)
      .map((part) => (/^<br/i.test(part) || !part.trim() ? part : `${open}${part}${close}`))
      .join("");
  });
}

/**
 * A [b] that closes nothing, or a [B] that is never closed (headings as well), would show as a raw tag: drop it. Data set
 * typos ("Ranged (Light),[b] and [b]Vigilance[b]") and older copies that lost a closing tag both do this,
 * and Review Updates compares text without markup, so a fixed data set never reaches those copies.
 */
function dropUnmatched(text, tag) {
  const re = new RegExp(`\\[(${tag}|${tag.toLowerCase()})\\]`, "g");
  const drop = [];
  let open = -1;
  for (const match of text.matchAll(re)) {
    if (match[1] === tag) {
      if (open >= 0) drop.push(open);
      open = match.index;
    } else {
      if (open < 0) drop.push(match.index);
      open = -1;
    }
  }
  if (open >= 0) drop.push(open);
  for (const index of drop.sort((a, b) => b - a)) text = text.slice(0, index) + text.slice(index + tag.length + 2);
  return text;
}

/**
 * @param {string} text - A stored description (HTML with OggDude markup).
 * @returns {string} The same text with [P] and [BR] turned into breaks.
 */
export function normalizeOggDudeBreaks(text) {
  if (typeof text !== "string" || !/\[|<br/i.test(text)) return text;
  const broken = text
    .replace(TAG_RE, (match, tag, offset, whole) => {
      // right after a block (a heading, a list...) the line has already ended
      if (BLOCK_END_RE.test(whole.slice(0, offset))) return "";
      return tag === "P" ? "<br><br>" : "<br>";
    })
    .replace(AFTER_HEADING_RE, "$1");
  // an opening tag missing its "]" ("[IScientist[i]", "[I[Enforcer[i]")
  const repaired = broken
    .replace(/\[([BI])\[(?=[A-Z])/g, "[$1]")
    .replace(/\[([BI])([A-Z][a-z]+)(?=[^\]a-z])/g, "[$1]$2");
  const paired = ["B", "I", "H1", "H2", "H3", "H4"].reduce(dropUnmatched, repaired);
  return splitInline(splitInline(paired, "B"), "I")
    .replace(LONG_RUN_RE, "<br><br>")
    // nothing to break away from at the very start
    .replace(LEADING_RE, (match, open) => open ?? "");
}
