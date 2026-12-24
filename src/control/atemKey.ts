// THE ATEM'S GRAPHICS KEY, its behaviour (docs/work-specs/bridge-atem-key): whether the mixer's key
// that carries NoaCG is on, and one press to switch it. Read every few seconds while the production
// page is open; ./polledSwitch.ts keeps the rules of reading and pressing.
//
// It warns and never decides: no state here stops a Take, and nothing but a press switches the key.

import type { AtemInfo, AtemKeyer, AtemKeySetup } from './playoutProtocol';
import { createPolledSwitch, type PolledIo, type PolledState } from './polledSwitch.ts';
import type { ReadyTone } from './readiness';
import { takeBounce } from './takeBounce.ts';

/** How often the key is read. */
export const ATEM_READ_MS = 3000;

/** The studio's ATEM in this browser: its address, and once chosen the key that carries NoaCG with
 *  what was on it then. */
export interface AtemSetup {
  host: string;
  dsk?: AtemKeySetup & { keyer: number };
}

export type AtemState = PolledState<AtemInfo, boolean>;

export interface AtemView {
  state: string;
  tone: ReadyTone;
  /** Two or three words beside the page's playout status; absent while the key is on, or unread. */
  badge?: string;
  /** What the button switches to; absent while there is nothing it may switch. */
  press?: 'on' | 'off';
  /** One sentence each: what went wrong, or what to know before a press. */
  notes: string[];
}

/** How many readings a refused press is said for: long enough to read, and gone before what it says
 *  about the mixer (fading, not answering) can be long out of date. */
const REFUSED_READINGS = 3;

/** What to say went wrong. A press that failed is said until a later reading shows the key as it was
 *  asked to be; a refused one, which sent nothing, for a few readings at most. An unclear one stays:
 *  a mixer that ignored it reads the same as before, and the operator has to know. */
function atemProblem({ read, sent }: AtemState, now: AtemKeyer | undefined): string | undefined {
  if (sent && sent.result.state !== 'ok') {
    const later = read ? read.at - sent.at : 0;
    const there = later > 0 && now?.onAir === sent.press && !now.inTransition;
    if (!there && (sent.result.uncertain || later < REFUSED_READINGS)) return sent.result.detail;
  }
  return read && read.result.state !== 'ok' ? read.result.detail : undefined;
}

/** What the row says, from what was read. */
export function atemKeyView(s: AtemState, dsk: NonNullable<AtemSetup['dsk']>): AtemView {
  const info = s.read?.result.state === 'ok' ? s.read.reading : undefined;
  const now = info?.keyers.find((k) => k.keyer === dsk.keyer);
  const failed = atemProblem(s, now);
  const notes = failed ? [failed] : [];
  const tone = (t: ReadyTone): ReadyTone => (failed ? 'bad' : t);
  if (!s.read) return { state: '…', tone: tone('idle'), notes };
  if (!info) return { state: 'Not answering', tone: 'bad', badge: 'Key?', notes };
  const changed = info.model !== dsk.model ? `This is ${info.model} now, not ${dsk.model}.`
    : !now ? `This ATEM has no DSK ${dsk.keyer}.`
      : now.fill.id !== dsk.fill || now.key.id !== dsk.key ? `DSK ${dsk.keyer} carries ${now.fill.name} now.`
        : null;
  if (changed || !now) return { state: 'Changed', tone: tone('warn'), badge: 'Key?', notes: [...notes, `${changed} Choose the key again in Playout settings.`] };
  if (now.tie) notes.push('TIE is on: the next transition at the mixer switches this key too.');
  if (!info.switchable) notes.push("NoaCG Bridge does not know this ATEM's software, so switch the key at the mixer.");
  const press = info.switchable && !now.inTransition ? { press: now.onAir ? 'off' as const : 'on' as const } : {};
  if (now.inTransition) return { state: 'Fading', tone: tone('warn'), notes };
  if (!now.onAir) return { state: 'Off', tone: tone('warn'), badge: 'Key off', ...press, notes };
  if (info.fadedToBlack) return { state: 'Faded to black', tone: tone('warn'), badge: 'Black', ...press, notes };
  return { state: 'On', tone: tone('ok'), ...press, notes };
}

/** A key as the settings list it: its number, and what is on it. */
export const keyerLabel = (k: AtemKeyer) => `DSK ${k.keyer} · ${k.fill.name}`;

/** The setup for a key of the mixer just read. */
export const setupOf = (host: string, info: AtemInfo, k: AtemKeyer): AtemSetup =>
  ({ host, dsk: { keyer: k.keyer, model: info.model, fill: k.fill.id, key: k.key.id } });

/** A stored setup, or undefined when it is not one. */
export function readAtemSetup(v: unknown): AtemSetup | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { host, dsk } = v as Record<string, unknown>;
  if (typeof host !== 'string' || !host.trim()) return undefined;
  const d = (dsk && typeof dsk === 'object' ? dsk : {}) as Record<string, unknown>;
  const whole = (n: unknown, min: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min;
  return {
    host: host.trim(),
    ...(whole(d.keyer, 1) && whole(d.fill, 0) && whole(d.key, 0) && typeof d.model === 'string' && d.model
      ? { dsk: { keyer: d.keyer, model: d.model, fill: d.fill, key: d.key } } : {}),
  };
}

/** What the page asks the Bridge for this setup: the mixer, and the key on (true) or off. */
export type AtemIo = PolledIo<AtemInfo, boolean>;

/** The key's lifetime on the page. A new setup is a new one. The button turns into its opposite as
 *  soon as a press is answered, so the second click of a double-click is dropped (./takeBounce.ts). */
export function createAtemKey(io: AtemIo, now: () => number = Date.now) {
  const bounce = takeBounce(now);
  const key = createPolledSwitch<AtemInfo, boolean>({
    ...io,
    send: async (on) => {
      const result = await io.send(on);
      bounce.took(String(on));
      return result;
    },
  }, ATEM_READ_MS, 'the mixer');
  return { ...key, press: async (on: boolean) => { if (!bounce.justTook(String(!on))) await key.press(on); } };
}
