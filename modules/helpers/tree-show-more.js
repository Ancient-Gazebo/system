/**
 * Show More on the long texts of a tree (specialization, Force power, signature ability).
 *
 * A row is as tall as its tallest box, so one long talent made every box beside it just as tall. Long
 * texts are therefore shortened behind a Show More link, and an opened box lies over the boxes below
 * it instead of stretching its row. One box is open at a time. What counts as long is measured, not
 * counted in characters: it depends on the window's width and on how many boxes the upgrade spans.
 */

/** Lines a shortened text shows. */
const SHOWN_LINES = 5;

/** A text is shortened only when it is longer than this. */
const LONG_LINES = 6;

export default class TreeShowMore {
  /**
   * @param {ApplicationV2} app   the item sheet; keeps which box is open, across re-renders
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

  /** Measure again if the tree's width changed. */
  static onResize(app) {
    const state = app._treeText;
    if (!state || state.grid.clientWidth === state.width) return;
    state.width = state.grid.clientWidth;
    this.refresh(app, state.grid);
  }

  /** Measure every box's text again and shorten the long ones, then open the one the user had open. */
  static refresh(app, grid) {
    if (!grid.clientWidth) return;
    const boxes = [...grid.querySelectorAll(".talent-block:not(.talent-hidden)")]
      .map((block) => ({ block, text: block.querySelector(".talent-body > .popout-editor") }))
      .filter(({ text }) => text);

    // Write, read, write: measuring box by box in between would lay the tree out once per box.
    for (const { block, text } of boxes) {
      this._unfloat(block);
      text.classList.remove("ffg-tree-short");
      text.style.maxHeight = "";
    }
    for (const box of boxes) {
      box.line = parseFloat(getComputedStyle(box.text).lineHeight) || 18;
      box.long = box.text.scrollHeight > box.line * LONG_LINES + 10; // its padding, and a taller dice symbol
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
        const toggle = (event) => {
          event.preventDefault();
          event.stopPropagation();
          this._toggle(app, grid, block);
        };
        link.addEventListener("click", toggle);
        link.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") toggle(event);
        });
        text.after(link);
      }
      text.dataset.shortHeight = `${Math.round(line * SHOWN_LINES)}px`;
      this._close(block);
    }

    const open = boxes.find(({ block, long }) => long && block.id === app._openTreeText);
    if (open) this._open(open.block);
  }

  static _toggle(app, grid, block) {
    const wasOpen = app._openTreeText === block.id;
    const other = grid.querySelector(".talent-block.ffg-tree-open");
    if (other) this._close(other);
    app._openTreeText = wasOpen ? null : block.id;
    if (wasOpen) return;
    this._open(block);

    // Bring the end of the text into view, but never at the cost of its beginning.
    const scroller = grid.closest(".tab") ?? grid.closest(".sheet-body");
    const fits = block.offsetHeight <= (scroller?.clientHeight ?? 0);
    block.scrollIntoView({ block: fits ? "nearest" : "start" });
  }

  static _open(block) {
    // not offsetHeight, which rounds: the boxes below would shift by a fraction of a pixel
    const height = () => parseFloat(getComputedStyle(block).height) || block.offsetHeight;
    const rowHeight = height();
    this._paint(block, true);
    block.classList.add("ffg-tree-open");
    // Take up no more of the row than the shut box did: the rest hangs over the boxes below.
    const extra = Math.max(0, height() - rowHeight);
    const margin = parseFloat(getComputedStyle(block).marginBottom) || 0;
    block.style.marginBottom = `${margin - extra}px`;
    block.style.minHeight = `${rowHeight}px`;
    // the link to the box on the right stays halfway up the row
    block.style.setProperty("--ffg-tree-row-middle", `${rowHeight / 2}px`);
  }

  static _close(block) {
    this._unfloat(block);
    this._paint(block, false);
  }

  static _unfloat(block) {
    block.classList.remove("ffg-tree-open");
    block.style.marginBottom = "";
    block.style.minHeight = "";
    block.style.removeProperty("--ffg-tree-row-middle");
  }

  static _paint(block, open) {
    const text = block.querySelector(".talent-body > .popout-editor");
    const link = block.querySelector(".ffg-tree-more");
    text.classList.toggle("ffg-tree-short", !open);
    text.style.maxHeight = open ? "" : text.dataset.shortHeight;
    link.textContent = game.i18n.localize(open ? "SWFFG.Tree.ShowLess" : "SWFFG.Tree.ShowMore");
    link.setAttribute("aria-expanded", String(open));
  }
}
