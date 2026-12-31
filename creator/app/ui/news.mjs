// Small messages in the window, and the sounds that go with an agent that is done or waits.
import { by, icon, make } from './dom.mjs';

const MARKS = {
  done: ['good', 'm3 8.5 3.3 3.3L13 5'],
  waiting: ['ask', 'M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8ZM8 7.5v3.3M8 5v.1'],
  failed: ['bad', 'M8 2.5 14.5 13.5h-13ZM8 6.5v3M8 11.6v.1'],
};
const STAYS = 8000;
let gone = null;

/** @param {{ kind: 'done'|'waiting'|'failed', title: string, body?: string }} news
 *  @param {() => void} [open] what a click on it does @param {{ name: string, press: () => void }} [more] a button in it */
export function tell({ kind, title, body }, open, more) {
  const box = by('news');
  const away = () => { clearTimeout(gone); if (box.matches(':popover-open')) box.hidePopover(); };
  away();
  const [how, path] = MARKS[kind];
  const words = [make('span', { class: how }, icon(path)), make('span', {}, title, body && make('small', {}, body))];
  box.replaceChildren(open ? make('button', { class: 'quiet', onclick: () => { away(); open(); } }, words) : make('div', { class: 'row' }, words),
    ...(more ? [make('button', { onclick: () => { away(); more.press(); } }, more.name)] : []),
    make('button', { class: 'quiet', ariaLabel: 'Close', onclick: away }, '×'));
  // An open window such as Settings lets nothing outside it be pressed.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(box);
  box.showPopover();
  const wait = () => { gone = setTimeout(() => (box.matches(':hover, :focus-within') ? wait() : away()), STAYS); };
  wait();
}

/** Pitches in hertz, one after another. */
const NOTES = { done: [523, 784], waiting: [659, 659], failed: [392, 294] };
let audio = null;

export function sound(kind) {
  audio ??= new AudioContext();
  void audio.resume().catch(() => {});
  NOTES[kind].forEach((pitch, i) => {
    const at = audio.currentTime + 0.03 + i * 0.14;
    const [tone, volume] = [audio.createOscillator(), audio.createGain()];
    tone.type = 'sine';
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(0.12, at + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.0005, at + 0.4);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.45);
  });
}
