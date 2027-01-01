// The page is built from elements and text, never from HTML in a string.
export const by = (id) => document.getElementById(id);
/** Parts of a page, out of lists in any depth. What is not there is left out. */
export const parts = (...all) => all.flat(Infinity).filter((one) => one !== null && one !== undefined && one !== false);
export const make = (tag, props = {}, ...children) => {
  const { class: name, ...rest } = props;
  const element = Object.assign(document.createElement(tag), rest);
  if (name) element.className = name;
  element.append(...parts(children));
  return element;
};
export const icon = (path) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
};

/** Gets a message ready that the person can still change. */
export function draft(text) {
  const message = by('message');
  message.value = [message.value, text].filter(Boolean).join('\n');
  message.dispatchEvent(new Event('input'));
  message.focus();
}

const last = {};
/** Whether something is new since it was drawn. What did not change is not drawn again: that would
 *  close an open list and take the focus away. */
export function fresh(name, ...what) {
  const now = JSON.stringify(what);
  if (last[name] === now) return false;
  last[name] = now;
  return true;
}

/** Opens a small list just above its button. */
export function above(button, popover) {
  popover.addEventListener('toggle', ({ newState }) => {
    if (newState !== 'open') return;
    const { left, top } = button.getBoundingClientRect();
    Object.assign(popover.style, { left: `${left}px`, bottom: `${innerHeight - top + 8}px`, maxHeight: `${top - 16}px` });
  });
}
