// A COMMA TYPED IN A NUMBER BOX (#4944). `readTypedCommas` is one listener for a whole page that
// makes it a decimal point. The browser drops a mark its own language does not use, so 52,3 typed in
// an English browser was 523 on air, and nobody on the desk thinks about the browser's language. It
// drops a second point the same way, so that one is answered here too (#5233).
//
// The exported pages carry this source and `numberText`'s (`NUMBER_COMMA_PAGE_JS`), so it reads
// nothing outside its body and uses no syntax the build lowers into a shared helper (no `?.`, no `??`).
import { numberText } from './numberText.js';

/**
 * One listener for every `<input type="number">` of a page, installed once.
 *
 * A typed comma goes into the box as a point, so the box shows the figure that airs. A figure that
 * can be read two ways (1,234), or has a second mark (1.2.3), is refused: the box goes back to what
 * stood in it before this edit, by the same `input` event as typing, and a note says what to type.
 * The rest of a refused figure is ignored until a key that is not a character, a click or leaving
 * the box, for the end of 1,234,567 is a figure of its own.
 *
 * An edit ends when the box is left, on Enter and at a click. It also starts over when the box holds
 * something that was not typed here (a press, another operator), so a refusal never takes back
 * somebody else's figure. A React box shows its own draft over such a value, so it says that value
 * in `data-value`.
 */
export function readTypedCommas(doc: Document, read: (raw: string) => string | null): void {
  let box: HTMLInputElement | null = null; // the box of the running edit
  let before = ''; // what stood in it when the edit began
  let last = ''; // what the last key here left in it
  let comma = false; // its point was typed as a comma
  let open = false; // it ends in a point, which a number box reports as no value, or leaves out
  let refused = false; // the rest of a refused figure is being typed
  let own = false; // the running event is this listener's
  let landed = false; // and its text arrived
  let key = ''; // the key pressed: Safari drops a mark it does not want before it says what is typed
  let composed = ''; // text that could not be stopped, as it was before the browser took marks out of it
  let note: HTMLElement | null = null;

  const numberBox = (e: Event): HTMLInputElement | null => {
    const t = e.target as HTMLInputElement | null;
    return t && t.tagName === 'INPUT' && t.type === 'number' && !t.readOnly && !t.disabled ? t : null;
  };
  const end = () => {
    box = null;
    comma = open = refused = false;
  };
  const follow = (t: HTMLInputElement) => {
    const used = t.getAttribute('data-value');
    if (t !== box) {
      end();
      box = t;
      before = last = t.value;
    } else if (t.value !== last) {
      before = last = t.value;
      comma = open = false;
    }
    if (used !== null) before = used;
  };
  const say = (t: HTMLInputElement, text: string) => {
    if (note) note.remove();
    const two = /^([-\u2212]?\d{1,3}),(\d{3})$/.exec(text);
    note = doc.createElement('div');
    note.setAttribute('role', 'status');
    note.setAttribute('data-number-note', '');
    note.style.cssText =
      'position:fixed;z-index:2147483647;max-width:280px;box-sizing:border-box;padding:6px 10px;border:1px solid #e06c75;border-radius:6px;background:#2a1b1e;color:#ffd9dc;font:13px/1.4 system-ui,sans-serif;pointer-events:none';
    (t.closest('dialog') || doc.body).appendChild(note);
    note.textContent = two
      ? text + ' is not used. Clear the box and type ' + two[1] + two[2] + ' or ' + two[1] + '.' + two[2] + '.'
      : (/\d/.test(text) ? text : 'This number') + ' is not used. Clear the box and type the number with one point.';
    const at = t.getBoundingClientRect();
    const view = doc.documentElement;
    const below = at.bottom + 4;
    note.style.left = Math.max(4, Math.min(at.left, view.clientWidth - note.offsetWidth - 4)) + 'px';
    note.style.top = (below + note.offsetHeight > view.clientHeight ? Math.max(4, at.top - note.offsetHeight - 4) : below) + 'px';
  };
  const clearNote = () => {
    if (note) note.remove();
    note = null;
  };
  const refuse = (t: HTMLInputElement, text: string) => {
    say(t, text);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (setter && setter.set) setter.set.call(t, before);
    last = before;
    comma = open = false;
    refused = true;
    own = true;
    t.dispatchEvent(new Event('input', { bubbles: true }));
    own = false;
    t.select();
  };
  const insert = (t: HTMLInputElement, text: string): boolean => {
    own = true;
    landed = false;
    doc.execCommand('insertText', false, text);
    own = false;
    return landed && !(t.value === '' && t.validity.badInput && /\d$/.test(text));
  };

  doc.addEventListener('beforeinput', (e) => {
    const t = numberBox(e);
    if (!t || own) return;
    const told = e.data === null && e.dataTransfer ? e.dataTransfer.getData('text/plain') : e.data;
    const hidden = told === '' && e.inputType === 'insertText';
    const data = hidden && (key === ',' || key === '.') ? key : told;
    // Something was typed, and neither the text nor the key says what: it may be a mark.
    const unknown = hidden && data === '' && key.length !== 1;
    key = composed = '';
    if (refused && t === box && /^insert/.test(e.inputType)) {
      e.preventDefault();
      return;
    }
    refused = false;
    follow(t);
    if (unknown && e.cancelable) {
      e.preventDefault();
      refuse(t, t.value);
      return;
    }
    // The box shows, and selects, its mark in the browser's language: 52,3 in German and Finnish.
    const picked = String(doc.getSelection() || '');
    const second = (open || t.value.indexOf('.') !== -1) && !/[.,\u066b]/.test(picked);
    if (!data || !/[.,]/.test(data)) return;
    // Text still being composed cannot be stopped here: the input event below answers it.
    if (!e.cancelable) {
      composed = data;
      if (data.indexOf(',') === -1) comma = false;
      return;
    }
    if (data.length === 1) {
      // The first point of a figure is the browser's. After that it drops one without a word (1.2.3 was 1.23).
      if (data === '.' && !open && t.value.indexOf('.') === -1 && !t.validity.badInput) {
        comma = false;
        return;
      }
      e.preventDefault();
      // With nothing selected, a point typed as a point is tried: the browser knows whether there is room.
      const clear = second && (data === ',' || comma || hidden || picked !== '');
      comma = data === ',';
      if (clear || !insert(t, '.')) refuse(t, t.value + data);
      return;
    }
    // One point pasted beside the box's own. An arrow key's step also comes as text, and is the whole new figure.
    // Firefox drops nothing, and may not tell what is selected: a pasted 39.4 may replace all of it.
    const kept = second && /^insertFrom/.test(e.inputType) && (picked !== '' || !/ Firefox\//.test(navigator.userAgent));
    comma = false;
    if (data.indexOf(',') === -1 && data.split('.').length < 3 && !kept) return;
    e.preventDefault();
    const plain = read(data);
    if (plain === null || second) say(t, data.trim());
    else if (!insert(t, plain)) refuse(t, data.trim());
  }, true);

  doc.addEventListener('input', (e) => {
    const t = numberBox(e);
    if (!t) return;
    // Not typing: an arrow key's step, or the value a refusal puts back.
    if (!(e instanceof InputEvent)) {
      if (!own) clearNote();
      return;
    }
    if (own) landed = e.data !== ''; // Safari tells of a dropped mark too, as an empty text
    // Only text that could not be stopped above comes this far.
    const said = composed || e.data || '';
    composed = '';
    if (!own && (/,|\..*\./.test(said) || (refused && t === box && /^insert/.test(e.inputType)))) {
      e.stopImmediatePropagation();
      refuse(t, said);
      return;
    }
    open = t.value.indexOf('.') === -1 && !!e.data && /\.$/.test(e.data);
    // The point is gone. A box says nothing of what is no number, so 1.23e tells nothing yet.
    if (!own && t.value.indexOf('.') === -1 && !t.validity.badInput) comma = false;
    if (comma && /^-?[1-9]\d{0,2}\.\d{3}$/.test(t.value)) {
      e.stopImmediatePropagation();
      refuse(t, t.value.replace('.', ','));
      return;
    }
    last = t.value;
    clearNote();
  }, true);

  doc.addEventListener('keydown', (e) => {
    key = numberBox(e) && !e.ctrlKey && !e.metaKey ? e.key : '';
    if (e.key === 'Enter') end();
    else if (e.ctrlKey || e.metaKey) refused = false; // a paste, Undo
    else if (e.key.length > 1 && !/^(?:Shift|Control|Alt|AltGraph|Meta|CapsLock|Process|Unidentified|Dead)$/.test(e.key)) refused = false;
  }, true);
  doc.addEventListener('pointerdown', end, true);
  doc.addEventListener('focusout', (e) => {
    if (!numberBox(e)) return;
    end();
    const left = note;
    if (left) setTimeout(() => { if (note === left) clearNote(); }, 6000);
  }, true);
  // The note stands at its box, so it goes when the page moves under it.
  doc.addEventListener('scroll', clearNote, true);
}

/** Both, as a page's script declares and starts them: the exported pages' copy. */
export const NUMBER_COMMA_PAGE_JS = `(${String(readTypedCommas)})(document, ${String(numberText)});`;
