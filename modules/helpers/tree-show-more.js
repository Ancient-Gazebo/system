/**
 * Show More on the longest texts of a tree (specialization, Force power, signature ability).
 *
 * A box is as tall as its text and stretches its whole row, so one very long talent left the other
 * boxes of the row mostly empty. The longest texts are shortened behind a Show More link; all others
 * stay whole. What counts as long is measured, not counted in characters: it depends on the window's
 * width and on how many boxes the upgrade spans.
 */

/** Lines a shortened text shows. */
const SHOWN_LINES = 14;

/** A text is shortened only when it is longer than this, so that Show More always reveals several lines. */
const LONG_LINES = 18;

export default class TreeShowMore {
  /**
   * @param {ApplicationV2} app   the item sheet; keeps which boxes the user opened, across re-renders
   * @param {HTMLElement} root    the sheet's content
   */
  static activate(app, root) {
    app._treeText?.observer.disconnect();
    app._treeText = null;
    const grid = root?.querySelector(".sheet-body .talent-grid");
    if (!grid) return;

    // The observer catches a tab being opened (the grid's width is 0 until then); the sheet's
    // setPosition calls `onResize` itself, so a resized window is right without waiting for a frame.
    const observer = new ResizeObserver(() => this.onResize(app));
    app._treeText = { grid, observer, width: null };
    this.onResize(app);
    observer.observe(grid);
  }

  /** Measure again if the tree's width changed. Its height changes whenever a box is opened or closed. */
  static onResize(app) {
    const state = app._treeText;
    if (!state || state.grid.clientWidth === state.width) return;
    state.width = state.grid.clientWidth;
    this.refresh(app, state.grid);
  }

  /** Measure every box's text again, and shorten the long ones the user has not opened. */
  static refresh(app, grid) {
    if (!grid.clientWidth) return;
    const opened = (app._openTreeTexts ??= new Set());
    const boxes = [...grid.querySelectorAll(".talent-block:not(.talent-hidden)")]
      .map((block) => ({ block, text: block.querySelector(".talent-body > .popout-editor") }))
      .filter(({ text }) => text);

    // Write, read, write: measuring box by box in between would lay the tree out once per box.
    for (const { text } of boxes) {
      text.classList.remove("ffg-tree-short");
      text.style.maxHeight = "";
    }
    for (const box of boxes) {
      box.line = parseFloat(getComputedStyle(box.text).lineHeight) || 18;
      box.long = box.text.scrollHeight > box.line * LONG_LINES;
    }
    for (const { block, text, line, long } of boxes) {
      let link = block.querySelector(".ffg-tree-more");
      if (!long) {
        link?.remove();
        continue;
      }
      if (!link) {
        link = document.createElement("a");
        link.className = "ffg-tree-more";
        link.setAttribute("role", "button");
        link.tabIndex = 0;
        link.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this._toggle(app, block, text, link);
        });
        link.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.stopPropagation();
          this._toggle(app, block, text, link);
        });
        text.after(link);
      }
      this._paint(text, link, opened.has(block.id), line);
    }
  }

  static _toggle(app, block, text, link) {
    const open = !app._openTreeTexts.has(block.id);
    if (open) app._openTreeTexts.add(block.id);
    else app._openTreeTexts.delete(block.id);
    this._paint(text, link, open, parseFloat(getComputedStyle(text).lineHeight) || 18);
    // Closing a tall box takes its link up with it: keep the box in view.
    if (!open) block.scrollIntoView({ block: "nearest" });
  }

  static _paint(text, link, open, line) {
    text.classList.toggle("ffg-tree-short", !open);
    text.style.maxHeight = open ? "" : `${Math.round(line * SHOWN_LINES)}px`;
    link.textContent = game.i18n.localize(open ? "SWFFG.Tree.ShowLess" : "SWFFG.Tree.ShowMore");
    link.setAttribute("aria-expanded", String(open));
  }
}
