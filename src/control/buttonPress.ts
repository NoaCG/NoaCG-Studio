// A BUTTON ON A DASHBOARD PAGE (docs/work-specs/dashboard-pages/spec.md D5 and D6, and press-rules.md):
// what it shows and offers, and what a press of it does. One press does what the button said, to the
// cue it said it to, or nothing, and then it says why.
//
// Nothing here knows what is on air by itself. The facts come from their owners: the live marker and
// what was last heard (./markerSender.ts), the Takes with no answer (./takesOut.ts). What a press came
// to is judged and kept by the board's own ./dockPress.ts. The sends are the page's verbs.
//
//   BUTTON FACTS   `buttonState`: the offer (Take, Out or none), the look and the word, for a graphic, a
//                  cue on a playout server and a message to a device (clip-rules.md), and for a whole folder
//                  (folder-rules.md)
//   ONE PRESS      `createButtonPresses`: noted when it goes down, judged when it comes up, and held
//                  back just after the button turned
//   OWN COLOUR     `ownColor`: no colour that could be taken for red
//
// Runtime imports carry `.ts`, so scripts/button-press.test.mjs runs it in Node.

import type { DashboardColor } from '../model/dashboardPages.ts';
import type { DockOutcome, DockPresses } from './dockPress.ts';
import { partOnAir, type FolderAir } from './folderAir.ts';
import { CUE_GONE, FOLDER_GONE, pinState, type PinMember } from './pinChips.ts';
import { clockText, type OscMark } from './oscMarks.ts';
import { TAKE_BOUNCE_MS } from './takeBounce.ts';
import { OWN_TURN_MS, TURN_HOLD_MS, turnedNote } from './takeTurned.ts';
import type { TakeOut } from './takesOut.ts';

export type ButtonOffer = 'take' | 'out';

interface CommonFacts {
  /** The cue's id, or the folder's. */
  cueId: string;
  name: string;
  /** What the cue plays (its graphic, its item, or itself for a message; a folder's kind and cues), or null: the
   *  cue was deleted, or the show no longer has it. A press holds it: another one by the time it comes up sends nothing. */
  target: string | null;
  /** This page's Take of this cue that has no answer (takesOut.ts `of`, serverTakesOut.ts `marks`). */
  taking?: TakeOut;
  /** A practice run: up is drawn blue. */
  practice?: boolean;
  /** Why a direct Take of the cue would not go, or null. */
  refused: string | null;
}

export interface GraphicFacts extends CommonFacts {
  kind: 'graphic';
  /** The page has read what is on air since it opened. */
  read: boolean;
  /** The page hears the show's log now. */
  known: boolean;
  /** The cue the live marker names on the graphic. This page's press moves it before any answer. */
  live: string | null;
  /** The cue that the last press or row known to have landed left there (markerSender.ts `heardUp`). */
  heardUp: string | null;
  /** The cue there once this page's presses still out land (markerSender.ts `onLayer`). */
  next: string | null;
  /** A Take of it got no answer, however long ago, and nothing newer is known there (markerSender.ts `mayBeUp`). */
  mayBeUp?: boolean;
  /** Up and yet not on air (pinChips.ts `PinMember`). */
  held?: PinMember['held'];
}

/** A clip, a sound, an OBS source or a graphic of another server: as its pin has it. */
export interface ServerFacts extends CommonFacts, Omit<PinMember, 'taking'> {
  kind: 'server';
  /** Its source has answered since the page opened, or no answer is on its way. */
  read: boolean;
  /** A Play through folder is running it: its Out takes that folder off. */
  folder?: string;
  /** The place its file is on with no name (./serverMember.ts). */
  nameless?: string;
}

/** A message to a device, or an OBS scene: never on air. */
export interface DeviceFacts extends CommonFacts {
  kind: 'device';
  /** Its Out message is owed, by itself or by a folder that sent it (folderPlayout.ts `owedOuts`). */
  owed: boolean;
  /** What its last send from this page came to (oscMarks.ts). */
  mark?: OscMark;
  /** Why its Take may do nothing, from the last look at Companion or OBS (deviceSays.ts). It stops no press. */
  warns?: { word: string; title: string; /** Companion presses its button all the same: that it went is said. */ goes?: true };
  /** What Companion has on its button now, where that is not the cue's name. `alters`: it changes by itself. */
  shows?: string;
  alters?: true;
}

/** Of a cue's own button. */
export type CueFacts = GraphicFacts | ServerFacts | DeviceFacts;

/** A folder that plays as one: Play through or All together. */
export interface FolderFacts extends CommonFacts {
  kind: 'folder';
  /** What its row says of it; absent for one with no cues. */
  air?: FolderAir;
  /** The cues of its order, as their own buttons have them: one that only a press takes is not the folder's to show. */
  members: readonly CueFacts[];
  /** Its own Take is still being sent (./folderPlayout.ts `running`). */
  running: boolean;
  /** It owes a device its Out message (`owesOut`); `outs`: such a message is on its way. */
  owed: boolean;
  outs: boolean;
  /** Its last Take missed a cue. */
  missed: boolean;
}

/** A button of a kind that a newer version made: this one cannot say what it points at, and sends nothing for it. */
export interface NewerFacts extends CommonFacts {
  kind: 'newer';
  target: null;
}

/** What the page knows of one button now. */
export type ButtonFacts = GraphicFacts | ServerFacts | DeviceFacts | FolderFacts | NewerFacts;

export interface ButtonState {
  /** What a press would do now. */
  offer: ButtonOffer | null;
  look: 'gone' | 'checking' | 'sending' | 'air' | 'last' | 'up' | 'practice' | 'off' | 'sent' | 'owed' | 'missed';
  /** On the button. */
  word: string;
  /** Why its Take is greyed; never for an Out. */
  refused: string | null;
  /** Its own colour may show. */
  own: boolean;
  /** What its Out does beyond the cue itself. */
  also?: string;
  /** Its Take is one message to a device. */
  sends?: boolean;
  /** Under its name while it is off: a warning of its device, with why, or that device's own words. */
  under?: { word: string; title?: string };
}

export const STILL_READING = 'Still reading what is on air. All out works now.';
export const MESSAGE_OUT = 'Its message is still being sent.';
export const NEWER_BUTTON = 'Reload the page to use this button';

/** Whether the cue is up as the page last heard it, whatever its own presses asked since; null when it is gone. */
export const heardOn = (f: ButtonFacts): boolean | null =>
  f.target === null ? null : f.kind === 'folder' ? f.members.some((m) => heardOn(m)) : f.kind === 'graphic' ? f.heardUp === f.cueId : f.kind === 'server' && f.up;

type Say = (offer: ButtonOffer | null, look: ButtonState['look'], word: string) => ButtonState;
const says = (member: PinMember) => pinState({ gone: null, live: false }, [member])!;

/** The first line that fits (press-rules.md R1, clip-rules.md C2 and C4). The offer comes from the facts,
 *  never from the word. */
export function buttonState(f: ButtonFacts): ButtonState {
  const state: Say = (offer, look, word) =>
    ({ offer, look, word, refused: offer === 'take' ? f.refused : null, own: look === 'off' || look === 'sent' });
  if (f.target === null) return state(null, 'gone', f.kind === 'newer' ? NEWER_BUTTON : f.kind === 'folder' ? FOLDER_GONE : CUE_GONE);
  return f.kind === 'folder' ? folderState(f, state) : f.kind === 'graphic' ? graphicState(f, state) : f.kind === 'server' ? serverState(f, state) : { ...deviceState(f, state), sends: true };
}

function graphicState(f: GraphicFacts, state: Say): ButtonState {
  if (!f.read && !f.taking) return state(null, 'checking', 'Checking');
  if (f.taking) return state('out', 'sending', says({ up: false, known: f.known, taking: f.taking }).short);
  // It was up, and a press of this page that takes it off has no answer.
  if (f.heardUp === f.cueId && f.next !== f.cueId) return state('out', 'sending', 'Sending');
  // The marker moved with a press of this page that has no answer: another cue may still be what airs.
  if (f.live === f.cueId && f.heardUp !== f.cueId) return state('out', 'sending', 'Sending');
  if (f.live === f.cueId) {
    const { kind, short } = says({ up: true, known: f.known, held: f.held });
    return state('out', f.practice ? 'practice' : kind === 'off' ? 'last' : kind, short);
  }
  // Nothing is marked there, so what may be on air is this cue: its Out stays, as the pin's and the verb bar's do.
  if (f.mayBeUp && !f.live && !f.next) return state('out', 'sending', says({ up: false, known: f.known, taking: 'unanswered' }).short);
  return state('take', f.known ? 'off' : 'checking', says({ up: false, known: f.known }).short);
}

function serverState(f: ServerFacts, state: Say): ButtonState {
  if (!f.read && !f.taking && !f.up) return state(null, 'checking', 'Checking');
  // A Take on its way may replace the very playback that is up.
  if (f.taking === 'sending' || (f.taking && !f.up)) return state('out', 'sending', says({ up: false, known: f.known, taking: f.taking }).short);
  const { kind, short } = says(f.up ? { up: true, known: f.known, held: f.held } : f);
  if (!f.up) return state('take', f.known ? 'off' : 'checking', short);
  const look = f.practice ? 'practice' : kind === 'off' ? 'last' : kind;
  return f.folder === undefined
    ? state('out', look, short)
    : { ...state('out', look, look === 'air' ? 'Folder on air' : short), also: `Out takes the folder ${f.folder} off` };
}

/** folder-rules.md F3: from what each of its cues' own buttons says. */
function folderState(f: FolderFacts, state: Say): ButtonState {
  const each = f.members.filter((m) => m.kind !== 'device').map(buttonState);
  const looks = (...of: ButtonState['look'][]) => each.filter((s) => of.includes(s.look));
  const airing = looks('air', 'last', 'practice').length;
  const part = f.air ? partOnAir({ ...f.air, holds: f.air.holds - (f.air.extra ?? 0) }, airing) : null;
  const words = part ? `${part} on air` : 'On air';
  if (f.practice && airing) return state('out', 'practice', words);
  if (looks('air').length) return state('out', 'air', words);
  if (airing) return state('out', 'last', `${words}?`);
  const up = looks('up');
  if (up.length) return state('out', 'up', (up.find((s) => s.word === 'On air?') ?? up[0]).word);
  const out = looks('sending');
  if (f.running || out.some((s) => s.word === 'Sending')) return state('out', 'sending', 'Sending');
  if (out.length) return state('out', 'sending', out[0].word);
  if (f.owed) return state('out', 'owed', 'Out owed');
  if (f.outs) return state(null, 'sending', 'Sending');
  const unsure = looks('checking', 'gone');
  if (unsure.some((s) => s.look === 'checking' && !s.offer)) return state(null, 'checking', 'Checking');
  if (unsure.length) return state('take', 'checking', unsure.every((s) => s.word === 'Checking') ? 'Checking' : 'Unknown');
  return f.missed ? state('take', 'missed', 'Not taken') : state('take', 'off', 'Off air');
}

const MARK_WORDS = { sent: 'Sent', refused: 'Not sent', uncertain: 'No reply', failed: 'Failed' } as const;

function deviceState({ owed, mark, warns, shows, alters }: DeviceFacts, state: Say): ButtonState {
  if (mark?.state === 'sending') return state(null, 'sending', 'Sending');
  if (owed) return state('out', 'owed', 'Out owed');
  const off = state('take', 'off', '');
  const over = mark?.which !== 'take' || mark.state === 'sent';
  if (warns && over && !(warns.goes && mark?.which === 'take')) return { ...off, under: { word: warns.word, title: warns.title } };
  // Its press has been seen to go: what a clock says now says more.
  if (mark?.which !== 'take' || (alters && over && !warns && !mark.fresh)) return shows ? { ...off, under: { word: shows } } : off;
  const said = state('take', 'sent', mark.state === 'sent' ? `Sent ${clockText(mark.at).slice(0, 5)}` : MARK_WORDS[mark.state]);
  return warns && over ? { ...said, under: { word: said.word, title: warns.title } } : said;
}

export interface ButtonPressIo {
  /** The clock of an event's `timeStamp` (`performance.now`). */
  now: () => number;
  /** The newest facts of a cue, not those of the last drawing. */
  facts: (cueId: string) => ButtonFacts;
  /** The board's own (./dockPress.ts): no other surface's marks. */
  dock: Pick<DockPresses, 'press' | 'say' | 'over'>;
  /** Before a Take that would go (./sampleName.ts): `held` while the page asks about it, `yes` when this
   *  press is the answer. `at`: when the press went down. */
  ask: (cueId: string, at: number) => 'go' | 'held' | 'yes';
  /** The page's verb: a direct Take, or the cue's own Out. `answered`: the press was the yes to a question. */
  send: (cueId: string, action: ButtonOffer, answered: boolean) => Promise<DockOutcome>;
  /** The status line. */
  note: (text: string) => void;
}

export interface ButtonPresses {
  /** What the page has just drawn: the offer of every cue with a button on any page. `at`: when. */
  drew: (offers: Iterable<readonly [cueId: string, offer: ButtonOffer | null]>, at?: number) => void;
  /** A finger, the mouse or Enter went down on a button. `at`: the event's own time. `by`: which finger
   *  (`pointerId`) or key. One Take is held at a time, and an Out waits for no other finger; the same finger
   *  down again has lost its up. */
  down: (button: string, cueId: string, at: number, by?: number | string) => void;
  /** It came up on a button, or off every one of them (null). It ends its own press and no other's. */
  up: (button: string | null, by?: number | string) => void;
  /** It ended in another way: the page turned, Arrange opened, the window lost focus. */
  cancel: () => void;
  /** A click that had no down, as a screen reader makes it. */
  click: (button: string, cueId: string, at: number) => void;
}

/** One cue's button over time, the same for each button of the cue. */
interface Kept {
  /** The offer as drawn, and the last one that was not none. */
  offer: ButtonOffer | null;
  was: ButtonOffer | null;
  /** How often the offer turned as drawn. */
  turns: number;
  /** A press made before this is the second half of a double click. `out`: it was of an Out. */
  quiet: { until: number; out: boolean } | null;
  /** A press made before this answers the button as it was before somebody else turned it. */
  holdUntil: number;
  /** This page's press on the button that a turn may answer: the first of those with no answer. */
  asked: { action: ButtonOffer; at: number; presses: number; out: number } | null;
}

interface Held {
  at: number;
  button: string;
  cueId: string;
  name: string;
  target: string | null;
  offer: ButtonOffer | null;
  turns: number;
  /** It was held back as it went down: nothing more comes of it. */
  dead: boolean;
}

export function createButtonPresses(io: ButtonPressIo): ButtonPresses {
  let kept = new Map<string, Kept>();
  const held = new Map<number | string, Held>();

  const changed = (name: string) => `${name} changed while you pressed, so nothing was sent.`;
  const fresh = (): Kept => ({ offer: null, was: null, turns: 0, quiet: null, holdUntil: -Infinity, asked: null });

  const say = (cueId: string, action: ButtonOffer, text: string) => {
    io.dock.say(cueId, action, text);
    io.note(text);
  };

  /** Whether a press made at `at` came too soon after the button turned (R3), and says so. */
  const tooSoon = (k: Kept, cueId: string, name: string, at: number): boolean => {
    if (k.quiet && at < k.quiet.until) {
      // A run of clicks never ends in a Take; a needed Out is never put off by pressing for it.
      if (k.quiet.out && k.offer === 'take') k.holdUntil = Math.max(k.holdUntil, at + TURN_HOLD_MS);
      return true;
    }
    if (at >= k.holdUntil || !k.offer) return false;
    // Pressed before the first drawing that offered anything.
    if (!k.turns) return say(cueId, k.offer, changed(name)), true;
    if (k.offer === 'take') k.holdUntil = Math.max(k.holdUntil, at + TURN_HOLD_MS);
    say(cueId, k.offer, turnedNote(name, k.offer === 'out' ? 'on' : 'off'));
    return true;
  };

  const run = async (f: ButtonFacts, k: Kept, action: ButtonOffer, answered: boolean) => {
    const { cueId, name } = f;
    const { refused } = buttonState(f);
    let came: DockOutcome | null = null;
    const judged = await io.dock.press(cueId, action, { onAir: action === 'out', takeRefusal: refused, offered: true }, async () => {
      const at = io.now();
      k.quiet = { until: at + TAKE_BOUNCE_MS, out: action === 'out' };
      const again = k.asked?.action === action && k.asked.out > 0 ? k.asked : null;
      const asked = again ?? { action, at, presses: 0, out: 0 };
      asked.presses += 1;
      asked.out += 1;
      k.asked = asked;
      try {
        return (came = await io.send(cueId, action, answered));
      } finally {
        asked.out -= 1;
        // A press that came to nothing asks for no turn: the next one is somebody else's.
        if (!came?.ok && !came?.uncertain && !asked.out && k.asked === asked) k.asked = null;
      }
    });
    if ('refused' in judged) return io.note(`${name}: ${judged.refused}`);
    const said = came as DockOutcome | null;
    if (said && !said.ok && said.note && !said.replaced) io.note(said.note);
    // Another screen's cue had already ended the Take when it was given up.
    if (action === 'take' && said?.uncertain && !io.facts(cueId).taking) io.dock.over(cueId);
  };

  const down: ButtonPresses['down'] = (button, cueId, at, by = 0) => {
    const k = kept.get(cueId) ?? fresh();
    held.delete(by);
    if (held.size && k.offer !== 'out') return;
    kept.set(cueId, k);
    const { name, target } = io.facts(cueId);
    held.set(by, { at, button, cueId, name, target, offer: k.offer, turns: k.turns, dead: tooSoon(k, cueId, name, at) });
  };

  const up: ButtonPresses['up'] = (button, by = 0) => {
    const h = held.get(by);
    held.delete(by);
    if (!h || h.dead || h.button !== button) return;
    const f = io.facts(h.cueId);
    const k = kept.get(h.cueId);
    const { offer, look, word } = buttonState(f);
    if (!k || k.turns !== h.turns || f.target !== h.target || offer !== h.offer) return say(h.cueId, h.offer ?? 'take', changed(h.name));
    if (!offer) return say(h.cueId, 'take', look === 'gone' ? `${word}.` : look === 'sending' ? MESSAGE_OUT : STILL_READING);
    const asked = offer === 'take' && !buttonState(f).refused ? io.ask(h.cueId, h.at) : 'go';
    if (asked !== 'held') void run(f, k, offer, asked === 'yes');
  };

  return {
    drew(offers, at = io.now()) {
      const now = new Map<string, Kept>();
      for (const [cueId, offer] of offers) {
        const k = kept.get(cueId) ?? fresh();
        now.set(cueId, k);
        // It offered nothing until now: a press made before this drawing was not of this offer.
        if (offer && !k.offer) k.holdUntil = Math.max(k.holdUntil, at);
        k.offer = offer;
        if (!offer || offer === k.was) continue;
        const first = k.was === null;
        k.was = offer;
        if (first) continue;
        k.turns += 1;
        // The turn that this page's own press asked for is no surprise, unless it comes late.
        const { asked } = k;
        const mine = !!asked && (asked.action === 'take') === (offer === 'out');
        if (mine) k.asked = null;
        if (mine && asked.presses === 1 && at - asked.at < OWN_TURN_MS) {
          k.quiet = { until: at + TAKE_BOUNCE_MS, out: offer === 'take' };
          // After the double click's wait a Take is held as after any other turn, and says so.
          if (offer === 'take') k.holdUntil = at + TURN_HOLD_MS;
        } else k.holdUntil = at + TURN_HOLD_MS;
      }
      kept = now;
    },
    down,
    up,
    cancel: () => held.clear(),
    click(button, cueId, at) {
      down(button, cueId, at, 'click');
      up(button, 'click');
    },
  };
}

/** The own colours as the button is filled. */
export const BUTTON_COLORS: Readonly<Record<DashboardColor, string>> = { blue: '#1f4f8f', teal: '#0f6466', green: '#2c6b34', purple: '#5b3a99', sand: '#7a6132', white: '#69758a' };

/** A cue's colour from the rundown (`#rrggbb`) as a button may wear it, or null: a clearly coloured hue
 *  from pink-red to yellow could be taken for live (D4). */
export function ownColor(color: string): string | null {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const span = max - min;
  if (!Number.isFinite(span)) return null;
  if (span === 0) return color;
  const saturation = span / (1 - Math.abs(max + min - 1));
  const sixth = max === r ? (g - b) / span : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  const hue = (sixth * 60 + 360) % 360;
  return saturation > 0.45 && (hue >= 330 || hue <= 60) ? null : color;
}
