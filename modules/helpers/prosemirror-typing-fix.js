/**
 * ProseMirror typing fix.
 *
 * Foundry's ProseMirror DOMParser moves every <img> out of the <p> around it before it parses, to
 * upgrade HTML written under an older schema. ProseMirror also calls that parser on the LIVE editor,
 * to read back what was just typed. There the paragraph can hold ProseMirror's own invisible spacer
 * images (`img.ProseMirror-separator`, drawn between two line breaks in Chromium). Moving those out of
 * the paragraph changes the editor's DOM behind its back, and it reads the change as the user deleting
 * the paragraph: in a description with a blank line made of <br><br>, as OggDude imports write them,
 * one typed letter wiped the whole paragraph - and the sheets save on close.
 *
 * Fix: leave the live editor's DOM alone and parse it as ProseMirror itself would. Its real images are
 * read through their own nodes, never through this clean-up. Parsing stored HTML is unchanged.
 */
export function registerProseMirrorTypingFix() {
  const prototype = globalThis.ProseMirror?.DOMParser?.prototype;
  const base = prototype && Object.getPrototypeOf(prototype);
  // Only where Foundry's parser overrides the library's own `parse`.
  if (!prototype || !Object.hasOwn(prototype, "parse") || typeof base?.parse !== "function") return;
  const original = prototype.parse;
  prototype.parse = function (dom, options) {
    // ProseMirror marks every element it has drawn in an editor with `pmViewDesc`.
    if (dom?.pmViewDesc) return base.parse.call(this, dom, options);
    return original.call(this, dom, options);
  };
}
