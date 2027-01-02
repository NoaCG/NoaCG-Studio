// The order of the graphics in the row, by hand: a small picture is dragged, or goes one place along by the keyboard. The row
// itself shows where it will stand. What the order means is the business of `arranged` in src/show.mjs.

/** So far the mouse may move in a click. */
const STILL = 6;
/** So near to an end of the row it scrolls. At its right end stands the plus. */
const [LEFT, RIGHT] = [40, 90];

/** @param {HTMLElement} row Its children with `data-place` are the places of the show, by the title of the graphic. Those with
 *    `data-moves` can be moved, by their folder
 *  @param {() => boolean} may
 *  @param {(graphic: string, before: string | null) => Promise<unknown>} arrange puts it before the place of this title, or last.
 *    Nothing comes back when nothing changed */
export function inOrder(row, may, arrange) {
  let drag = null; // { tile, id, x, from, began }
  let sends = false;
  const places = () => [...row.children].filter((one) => one.dataset.place !== undefined);
  const after = (tile) => { const all = places(); return all[all.indexOf(tile) + 1] ?? null; };
  /** Before this place, or behind the last one: what stands behind them all is no place in the show. */
  const put = (tile, before) => { if (after(tile) !== before) row.insertBefore(tile, before ?? places().at(-1).nextSibling); };
  const tileOf = (target) => target.closest?.('#strip > [data-moves]');

  const follow = () => {
    const { tile, x } = drag;
    put(tile, places().find((one) => { const { left, width } = one.getBoundingClientRect(); return one !== tile && x < left + width / 2; }) ?? null);
  };
  const scroll = () => {
    if (!drag?.began) return;
    // The row was drawn anew, so this picture is not in it any more.
    if (drag.tile.parentNode !== row) return stop();
    const { left, right } = row.getBoundingClientRect();
    const by = drag.x < left + LEFT ? -10 : drag.x > right - RIGHT ? 10 : 0;
    const was = row.scrollLeft;
    if (by) row.scrollLeft += by;
    if (row.scrollLeft !== was) follow();
    requestAnimationFrame(scroll);
  };
  const stop = () => {
    const one = drag;
    drag = null;
    if (!one?.began) return null;
    row.classList.remove('arranging');
    one.tile.classList.remove('moving');
    if (row.hasPointerCapture(one.id)) row.releasePointerCapture(one.id);
    return one.tile.parentNode === row ? one : null;
  };
  const send = async (tile, from) => {
    const to = after(tile);
    if (to === from) return;
    sends = true;
    const done = await arrange(tile.dataset.moves, to?.dataset.place ?? null).finally(() => { sends = false; });
    if (!done && tile.parentNode === row && (!from || from.parentNode === row)) put(tile, from);
  };

  // A picture can be dragged as a picture too, and then no pointer comes any more.
  row.addEventListener('dragstart', (event) => event.preventDefault());
  row.addEventListener('pointerdown', (event) => {
    drag = null;
    const tile = tileOf(event.target);
    // A finger scrolls the row.
    if (!tile || event.button !== 0 || event.pointerType === 'touch' || event.target.closest('input, .bin, .again') || !may() || sends) return;
    drag = { tile, id: event.pointerId, x: event.clientX, from: after(tile), began: false };
  });
  row.addEventListener('pointermove', (event) => {
    if (event.pointerId !== drag?.id) return;
    if (!drag.began) {
      // Let go outside the row.
      if (!(event.buttons & 1)) { drag = null; return; }
      if (Math.abs(event.clientX - drag.x) < STILL) return;
      if (drag.tile.parentNode !== row || !may()) { drag = null; return; }
      drag.began = true;
      // From now on the click is the row's, and not one on the picture.
      row.setPointerCapture(drag.id);
      row.classList.add('arranging');
      drag.tile.classList.add('moving');
      requestAnimationFrame(scroll);
    }
    drag.x = event.clientX;
    if (drag.tile.parentNode === row) follow();
  });
  row.addEventListener('pointerup', (event) => { if (event.pointerId === drag?.id) { const one = stop(); if (one) void send(one.tile, one.from); } });
  const giveUp = () => { const one = stop(); if (one && (!one.from || one.from.parentNode === row)) put(one.tile, one.from); };
  row.addEventListener('pointercancel', giveUp);
  window.addEventListener('blur', giveUp);
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape' && drag?.began) { event.preventDefault(); event.stopPropagation(); giveUp(); } }, true);

  row.addEventListener('keydown', (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const tile = tileOf(event.target);
    if (!tile || !may() || sends || drag?.began) return;
    // Graphics with one title are one place of the show.
    const all = [...new Set(places().map((one) => one.dataset.place))];
    const at = all.indexOf(tile.dataset.place);
    if (all[at + by] === undefined) return;
    sends = true;
    // The program draws the row anew, and the keyboard stays where it was.
    void arrange(tile.dataset.moves, all[by < 0 ? at - 1 : at + 2] ?? null).finally(() => { sends = false; });
  });
}
