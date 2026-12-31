// THE BOX OF NAMES on the two exported operator pages (controlPanelHtml.ts and
// productionControllerHtml.ts), which ship without React. The studio draws the same one in
// components/fields/NameBox.tsx; whom a name means is one function for all of them (./litNames.ts).
//
// Written in the page's own language: no backticks and no template syntax inside.

import { LIT_NAMES_PAGE_JS } from './litNames';

export const NAME_BOX_PAGE_CSS = `
  .names { display:flex; gap:4px; position:relative; }
  .names input { flex:1 1 auto; min-width:0; text-align:center; text-overflow:ellipsis; }
  .names .step { font:inherit; color:var(--text); background:var(--bg); border:1px solid var(--line); border-radius:6px; width:44px; flex:0 0 auto; padding:0; cursor:pointer; }
  .names-list { position:absolute; top:calc(100% + 3px); left:0; right:0; z-index:30; max-height:260px; overflow-y:auto; background:var(--bg); border:1px solid var(--line); border-radius:6px; }
  .names-list div { padding:7px 10px; cursor:pointer; }
  .names-list div[aria-selected="true"], .names-list div:hover { background:var(--line); }
`;

export const NAME_BOX_PAGE_JS = `
${LIT_NAMES_PAGE_JS}
// c: the control, key: its box (its cue and its field). text() is the list's text now, value() the box's,
// write(v) puts one in it. held(f), where given: true while f has to wait its turn.
function nameBox(c, key, text, value, write, held) {
  var reading = c.names.reading, draft = null, marked = null, shown = [];
  var wrap = tableElement('div', '', { 'class': 'names' });
  var input = tableElement('input', '', { type: 'text', role: 'combobox', 'aria-label': c.label, 'aria-expanded': 'false', autocomplete: 'off', spellcheck: 'false' });
  var list = tableElement('div', '', { 'class': 'names-list', role: 'listbox', 'aria-label': c.label });
  function paint() {
    input.value = draft === null ? litBoxes.shown(text(), value(), reading) : draft;
    list.remove();
    list.textContent = '';
    shown = marked === null ? [] : namesShown(litBoxes.offers(text(), reading), draft);
    input.setAttribute('aria-expanded', String(shown.length > 0));
    if (shown.length === 0) return;
    shown.forEach(function (name, i) {
      list.appendChild(tableElement('div', name, { role: 'option', 'aria-selected': String(i === marked) })).onclick = function () { put(name); };
    });
    wrap.appendChild(list);
    list.scrollIntoView({ block: 'nearest' });
    if (list.children[marked]) list.children[marked].scrollIntoView({ block: 'nearest' });
  }
  function put(next) {
    draft = marked = null;
    if (next !== null && next !== value()) write(next);
    paint();
  }
  function leave() { put(draft === null ? null : litBoxes.typed(text(), draft, reading)); }
  function show() { marked = litBoxes.at(text(), value(), reading); paint(); }
  function step(dir) {
    if (held && held(function () { step(dir); })) return;
    put(litBoxes.step(key, text(), value(), dir, reading));
  }
  // A press on a name leaves the focus in the box, which would take the edit back first.
  list.onmousedown = function (e) { e.preventDefault(); };
  input.onclick = function () { if (draft === null) { input.select(); show(); } };
  input.oninput = function () { draft = input.value; marked = nameMarked(namesShown(litBoxes.offers(text(), reading), draft), draft, litBoxes.typed(text(), draft, reading)); paint(); };
  // Another window in front takes nothing: the edit goes on when this one is back.
  input.onblur = function () { if (document.activeElement !== input) leave(); };
  input.onkeydown = function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (marked === null) show();
      else { marked = Math.max(0, Math.min(marked + (e.key === 'ArrowDown' ? 1 : -1), shown.length - 1)); paint(); }
    } else if (e.key === 'Enter' && marked !== null) {
      e.preventDefault();
      if (shown[marked] !== undefined) put(shown[marked]);
      else leave();
    } else if (e.key === 'Escape' && marked !== null) {
      // It closes the list alone: nothing under it takes the key too.
      e.preventDefault();
      e.stopPropagation();
      put(null);
    }
  };
  [[-1, '\\u2212', 'Previous name'], [1, '+', 'Next name']].forEach(function (d) {
    var press = tableElement('button', d[1], { type: 'button', 'class': 'step', 'data-held-runs': '', title: d[2] });
    press.onclick = function () { step(d[0]); };
    wrap.appendChild(press);
    if (d[0] < 0) wrap.appendChild(input);
  });
  paint();
  return { element: wrap, paint: function () { if (draft === null) paint(); } };
}
`;
