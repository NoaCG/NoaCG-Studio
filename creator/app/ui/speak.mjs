// The microphone. It is open only from a press to the end of listening, and as long as it is a line over the buttons says
// so. The program has the engine and hands the words back; they go into the message, where the person reads and sends them.
import { above, by, fresh, make } from './dom.mjs';
import { fitted } from './words.mjs';

const { creator } = window;
/** Somewhat longer than the program's own times: whatever happens to it, the microphone closes. */
const MOST = 310_000;
const QUIET = 80_000;
/** So long nothing at all may arrive before the device is named. */
const SILENT = 3000;
/** No word is put in while the person is in the middle of one. */
const TYPED = 700;
/** So long after the end of a dictation nothing is sent: the second half of a double press comes before anybody read them. */
const READ = 800;
/** The 25 languages of the model. */
const LANGUAGES = ['bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'es', 'sv', 'uk'];
const WHY = {
  quiet: 'Listening ended after a minute without speech.',
  long: 'Listening ends after five minutes. Press the microphone to go on.',
  late: 'The microphone did not open. Press it again.',
  away: 'Listening ended when you went to another window.',
  left: 'Listening ended with the project. What was not written yet is gone.',
  ended: 'The speech engine ended, and the last words are lost. Press the microphone to say them again.',
  cannot: 'The speech engine cannot start. Remove the download in the settings and get it again.',
  unplugged: 'The microphone is gone. Connect it and press again.',
};
const NO = {
  NotAllowedError: 'This computer does not let Creator use the microphone.',
  NotFoundError: 'No microphone was found. Connect one and press again.',
  NotReadableError: 'The microphone cannot be opened. Another program may be using it.',
};

let act; let tell; // how ui.mjs asks the program for something, and shows a small message
let view = null;
let state = 'off'; // or starting, listening, writing
let number = Infinity; // the press as the program counts it. What comes before that is known belongs to an older one
let turn = 0; // the press that this page counts, which is known before the program answers
let note = null; // { text, why } what the line says while the microphone is closed
let open = null; // what has to be closed: the microphone and its sound
let silent = null; // the name of a device that gives no sound at all
let waits = []; // words that cannot go in yet
let typed = 0;
let wrote = 0;
let composing = false;
let spoken = false; // words were put in, so taking back is about them

/** The name of the computer's own dictation. */
const OWN = navigator.userAgent.includes('Windows') ? 'Windows voice typing' : 'This computer’s dictation';
const size = (bytes) => `${(bytes / 1e9).toFixed(1)} GB`;

export const busy = () => state !== 'off' || waits.length > 0 || Date.now() - wrote < READ;
/** Whether Ctrl+Z stays with the message, even when nothing stands in it any more. */
export const keepsUndo = (target) => busy() || (spoken && by('write').contains(target));
export const sent = () => { spoken = false; note = null; };

/** Closes the microphone, whatever else happens. */
function shut() {
  const was = open;
  open = null;
  silent = null;
  if (!was) return;
  for (const timer of was.timers) clearTimeout(timer);
  for (const track of was.stream?.getTracks() ?? []) { track.onended = null; track.stop(); }
  void was.audio.close().catch(() => {});
}

function be(next, why = null) {
  // Also when no more words came: the press before only ended listening.
  if (state === 'writing') wrote = Date.now();
  // The button cannot be pressed while the last words are written, and would lose the keyboard to nobody.
  if (next === 'writing' && document.activeElement === by('transcribe')) by('message').focus();
  state = next;
  if (next !== 'starting' && next !== 'listening') { turn += 1; shut(); }
  if (why) note = { why, text: WHY[why] ?? why };
  draw();
}

/** Ends listening. The last words still come. */
export function stop(why = null) {
  if (state !== 'starting' && state !== 'listening') return;
  be(state === 'listening' ? 'writing' : 'off', why);
  void act('hearend');
}

async function listen() {
  const mine = turn += 1;
  note = null;
  by('message').focus();
  const audio = new AudioContext({ sampleRate: 16_000 });
  const own = open = { audio, stream: null, timers: [] };
  be('starting');
  const mineStill = () => mine === turn && open === own;
  number = Infinity;
  try {
    const of = await act('hear');
    if (!mineStill()) return;
    if (of === null) return be('off');
    number = of;
    await audio.audioWorklet.addModule('ear.mjs');
    if (!mineStill()) return;
    // The model knows noise. What a call does against it takes parts of words away.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false } });
    // The question of the system can take longer than the person's patience.
    if (!mineStill()) { for (const track of stream.getTracks()) track.stop(); return; }
    own.stream = stream;
    const [device] = stream.getAudioTracks();
    device.onended = () => stop('unplugged');
    const yes = await act('hearing', of);
    if (!mineStill()) return;
    if (yes !== true) return be('off');
    const ear = new AudioWorkletNode(audio, 'ear', { numberOfOutputs: 0 });
    let any = false;
    ear.port.onmessage = ({ data }) => {
      if (open !== own) return;
      if (!any && data.some((value) => Math.abs(value) > 1e-4)) { any = true; if (silent) { silent = null; draw(); } }
      void creator.do('heard', of, data).catch(() => {});
    };
    audio.createMediaStreamSource(stream).connect(ear);
    own.timers.push(setTimeout(() => { if (!any && open === own) { silent = device.label || 'the microphone'; draw(); } }, SILENT), setTimeout(() => stop('long'), MOST));
    quiet();
  } catch (error) {
    if (!mineStill()) return;
    be('off', NO[error.name] ? error.name : `The microphone cannot be opened. (${error.message})`);
    note.text = NO[error.name] ?? note.text;
    draw();
    void act('hearend');
  }
}

let lately = null;
function quiet() { clearTimeout(lately); const own = open; if (own) own.timers.push(lately = setTimeout(() => { if (open === own) stop('quiet'); }, QUIET)); }

/** Whether nothing was chosen yet, or what was chosen is not here. */
const asks = () => view.speech && (view.speech.how === 'here' ? !view.speech.has : !(view.speech.how === 'computer' && view.speech.system));

function press() {
  const { speech, dictation } = view;
  if (state === 'starting' || state === 'listening') return stop();
  if (state === 'writing') return;
  // Before the first choice the button opens the list.
  if (asks()) return;
  if (speech?.how === 'here') return void listen();
  by('message').focus();
  if (dictation) void act('dictate');
}

/** Puts words into the message at its cursor. They replace nothing and take the cursor from no other field. */
function write() {
  if (!waits.length) return;
  const message = by('message');
  if (composing || Date.now() - typed < TYPED || document.querySelector('dialog[open]')) return void setTimeout(write, 200);
  const at = message.selectionEnd;
  const words = fitted(message.value.slice(0, at), waits.shift(), message.value.slice(at));
  message.setSelectionRange(at, at);
  // As typed, so that Ctrl+Z takes it back. That works only in the field that has the cursor.
  if (document.activeElement === message) { document.execCommand('insertText', false, words); typed = 0; } else { message.setRangeText(words, at, at, 'end'); message.dispatchEvent(new Event('input')); }
  spoken = true;
  wrote = Date.now();
  write();
  draw();
}

/** The project was left: nothing of it comes into the next one. */
export function leave() {
  const lost = state === 'listening' || state === 'writing' || waits.length > 0;
  waits = [];
  spoken = false;
  if (state !== 'off') { void act('hearend'); be('off'); }
  note = null;
  if (lost) tell({ kind: 'waiting', title: 'Dictation ended', body: WHY.left });
}

function hear({ state: next, number: of, words, why }) {
  if (of < number) return;
  if (words) { waits.push(words); quiet(); write(); return draw(); }
  if (why === 'left') { if (state !== 'off') leave(); return; }
  // This page ended it already, and hears of the time before.
  if (next === 'starting' || (next === 'listening' && state !== 'starting')) return;
  be(next, why);
}

const quietly = (text, onclick, title = '') => make('button', { type: 'button', class: 'quiet', title, onclick }, text);
/** The computer's own dictation, for a language that this one does not know. Only ever by a press. */
const other = () => view.speech?.system && quietly(OWN, () => { if (state === 'listening' || state === 'starting') stop(); note = null; draw(); by('message').focus(); void act('dictate'); }, 'For a language that Creator’s own dictation does not know');

function draw() {
  if (!view) return;
  const { speech, dictation } = view;
  const button = by('transcribe');
  button.hidden = !dictation && !speech;
  const on = state === 'starting' || state === 'listening';
  button.ariaPressed = String(on);
  button.disabled = state === 'writing' || Boolean(speech && speech.done !== null);
  button.popoverTargetElement = asks() ? by('dictation') : null;
  if (!speech) return;
  const getting = speech.done !== null;
  const writes = state === 'writing' || (state === 'off' && waits.length > 0);
  const trouble = speech.trouble && !speech.has ? { text: speech.trouble } : null;
  const says = state === 'starting' ? 'Starting' : state === 'listening' ? (silent ? `No sound comes from “${silent}”. Is it on, and is it the right one?` : 'Listening') : writes ? 'Writing the last words' : getting ? `Downloading dictation, ${Math.floor(speech.done / speech.size * 100)} %` : (note ?? trouble)?.text;
  const line = by('hearing');
  line.hidden = !says;
  line.classList.toggle('on', state === 'listening');
  if (fresh('hearing', says, state, getting, note, trouble)) line.replaceChildren(...[
    make('span', { role: 'status' }, says ?? ''),
    getting && state === 'off' && !writes && quietly('Stop', () => act('stopspeech')),
    state === 'off' && !writes && !getting && note?.why === 'NotAllowedError' && navigator.userAgent.includes('Windows') && quietly('Open Windows’ settings', () => act('microphones')),
    (state === 'listening' || (state === 'off' && !writes && !getting && ((note && !['quiet', 'long', 'away'].includes(note.why)) || trouble)) || (getting && state === 'off' && !writes)) && other(),
  ].filter(Boolean));
  const settings = by('dictating');
  settings.hidden = !speech.has && !(speech.how && speech.system);
  if (fresh('dictating', speech.has, speech.how, speech.system, getting, state)) settings.replaceChildren(...[
    make('h3', {}, 'Dictation'),
    speech.system && make('label', {}, make('input', { type: 'radio', name: 'dictateby', checked: speech.how === 'here', onchange: () => act('dictateby', 'here') }), 'Creator’s own'),
    speech.system && make('label', {}, make('input', { type: 'radio', name: 'dictateby', checked: speech.how === 'computer', onchange: () => act('dictateby', 'computer') }), OWN),
    speech.has && make('div', {}, make('button', { type: 'button', disabled: state !== 'off', onclick: () => act('removespeech') }, 'Remove the downloaded dictation')),
  ].filter(Boolean));
}

/** @param {(name: string, ...args: unknown[]) => Promise<unknown>} ask
 *  @param {(news: object) => void} say */
export function startSpeaking(ask, say) {
  act = ask;
  tell = say;
  const message = by('message');
  message.after(make('div', { id: 'hearing', hidden: true }));
  by('heard').after(make('section', { id: 'dictating', ariaLabel: 'Dictation', hidden: true }));
  document.body.append(make('div', { id: 'dictation', popover: 'auto', ariaLabel: 'Dictation' }));
  above(by('transcribe'), by('dictation'));
  by('dictation').addEventListener('beforetoggle', ({ newState }) => {
    if (newState !== 'open') return;
    const names = new Intl.DisplayNames('en', { type: 'language' });
    const choose = (what) => () => { by('dictation').hidePopover(); void act(...what); };
    by('dictation').replaceChildren(...[
      make('button', { type: 'button', onclick: choose(['getspeech']) }, make('span', {}, `Download dictation, ${size(view.speech.size)}`, make('small', {}, `What you say stays on this computer. ${new Intl.ListFormat('en').format(LANGUAGES.map((one) => names.of(one)).sort())}. Speech model: Parakeet by NVIDIA, CC BY 4.0`))),
      view.speech.system && make('button', { type: 'button', onclick: async () => { by('dictation').hidePopover(); message.focus(); await act('dictateby', 'computer'); void act('dictate'); } }, make('span', {}, OWN, OWN.startsWith('Windows') && make('small', {}, 'Sends what you say to Microsoft'))),
    ].filter(Boolean));
  });
  by('transcribe').addEventListener('click', press);
  // The cursor stays where the words go.
  by('transcribe').addEventListener('mousedown', (event) => event.preventDefault());
  message.addEventListener('compositionstart', () => { composing = true; });
  message.addEventListener('compositionend', () => { composing = false; typed = Date.now(); });
  message.addEventListener('beforeinput', ({ inputType }) => { if (inputType.startsWith('insert') && document.activeElement === message) typed = Date.now(); });
  // Another window takes the cursor away only for a while, and the buttons below belong to the message.
  by('write').addEventListener('focusout', ({ relatedTarget }) => { if (document.hasFocus() && !by('write').contains(relatedTarget)) spoken = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop('away'); });
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing || (state !== 'starting' && state !== 'listening') || document.querySelector(':popover-open:not(#news), dialog[open]')) return;
    event.stopImmediatePropagation();
    stop();
  }, true);
  creator.onSpeech(hear);
}

export function drawSpeaking(next) { view = next; draw(); }
