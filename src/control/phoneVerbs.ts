// WHAT THE PHONE PAGE'S BUTTONS DO (docs/work-specs/phone-page/spec.md D3, D5, D10): whether a press
// goes, which of the page's verbs it runs, what it came to, and whose sentence the note line keeps.
// The lock, the ten seconds and the marks are ./phonePresses.ts.
//
// Plain functions; the page, its verbs and its note line come in as they are at the press:
// scripts/phone-verbs.test.mjs runs it in Node.

import { preparedCue } from '../model/productionData.ts';
import type { ShowCue } from '../model/shows.ts';
import { REPLACED_NOTE, type GraphicVerbs } from './graphicVerbs.ts';
import type { PressDone } from './panelActions.ts';
import { phoneStopOf, valuesOf, type PhonePress, type PhonePresses, type PhoneState } from './phonePresses.ts';
import type { TakeOut } from './takesOut.ts';
import type { judgeTrigger } from './verbDispatch.ts';

/** The page as its latest render has it. */
export interface PhonePage {
  /** It can send nothing: no connection, or nobody signed in. */
  away: boolean;
  /** It hears what is on air. */
  airKnown: boolean;
  cues: readonly ShowCue[];
  graphicOf: (cue: ShowCue) => string | null | undefined;
  /** The graphics on this one's layer, itself included. */
  sameLayer: (graphic: string) => string[];
  judge: (cue: ShowCue) => ReturnType<typeof judgeTrigger>;
  /** The page's Takes with no answer yet (./takesOut.ts). */
  takes: ReadonlyMap<string, TakeOut>;
  allOut: () => Promise<unknown>;
}

export interface PhoneVerbIo {
  verbs: () => Pick<GraphicVerbs, 'under' | 'takeGraphic' | 'outGraphic'>;
  page: () => PhonePage;
  /** The cue on air by graphic, as it is now. */
  liveCue: () => Readonly<Record<string, string | null | undefined>>;
  online: () => boolean;
  /** The page's note line: a fold over the sentence shown. */
  note: (fold: (shown: string | null) => string | null) => void;
}

export interface PhoneVerbs {
  play: (cueId: string) => void;
  /** A card's button, + or -: `press` is the page's own verb for it. */
  bump: (graphic: string, press: () => Promise<PressDone>, label: string, button: string) => void;
  /** "Show the new values" of a source: `press` sends it once, and stops when `limit` does. */
  values: (sourceId: string, press: (limit: AbortSignal) => Promise<{ sure: boolean; note?: string }>) => void;
  out: (graphic: string) => void;
  allOut: () => void;
}

/** A Play of the graphic from this phone with no answer yet. One an Out replaced holds nothing. */
export function phoneTaking(marks: PhoneState['marks'], takes: PhonePage['takes'], graphic: string): TakeOut | undefined {
  const mark = marks.find((m) => m.kind === 'play' && m.graphic === graphic);
  return mark?.state === 'sending' ? 'sending' : mark ? takes.get(graphic) : undefined;
}

/** What a Play waits for: a Play of the graphic, or an Out on its layer. */
export function phoneHeld(marks: PhoneState['marks'], takes: PhonePage['takes'], graphic: string, layer: readonly string[]): TakeOut | undefined {
  return phoneTaking(marks, takes, graphic) ?? (phoneStopOf(marks.filter((m) => m.state === 'sending'), layer) ? 'sending' : undefined);
}

/** An Out of the graphic from this phone, in the card's words. Until it is answered the graphic may still be up. */
export function phoneOuting(marks: PhoneState['marks'], graphic: string): TakeOut | undefined {
  const mark = phoneStopOf(marks, [graphic]);
  return mark && (mark.state === 'sending' ? 'sending' : 'unanswered');
}

/** THE NOTE LINE'S OWNER. A press clears the line as it starts. After that it never writes over, or
 *  clears, what a later press said: a slow press that ends must not hide why the next one failed. An
 *  All out that failed stands over every press but the next one started. */
function noteOwners(write: PhoneVerbIo['note']) {
  let presses = 0;
  /** Which press said a sentence, since the line was last cleared. */
  const saidBy = new Map<string, number>();
  const ALL_OUT = Infinity;
  const kept = (shown: string | null, press: number) => shown !== null && (saidBy.get(shown) ?? 0) > press;
  return () => {
    const press = (presses += 1);
    /** The verb's own sentence, held until the press ends: one not confirmed says nothing here. */
    let heard: string | null = null;
    return {
      hear: (text: string) => { heard = text; },
      started() {
        saidBy.clear();
        write(() => null);
      },
      /** It landed, or failed for certain. */
      settled(text?: string) {
        const said = text ?? heard;
        if (!said || said === REPLACED_NOTE) return;
        saidBy.set(said, Math.max(press, saidBy.get(said) ?? 0));
        write((shown) => (kept(shown, press) ? shown : said));
      },
      /** Its mark says that it was not confirmed, and the line must not stand in front of that. */
      unsure: () => write((shown) => (kept(shown, press) ? shown : null)),
      /** All out has written its own sentence, if it had one. */
      allOutSaid: () => write((shown) => {
        if (shown !== null && !shown.startsWith('✓') && !saidBy.has(shown)) saidBy.set(shown, ALL_OUT);
        return shown;
      }),
    };
  };
}

export function createPhoneVerbs(presses: PhonePresses, io: PhoneVerbIo): PhoneVerbs {
  const owner = noteOwners(io.note);
  const marks = () => presses.get().marks;
  const canSend = () => !io.page().away && io.online();

  /** What starts something runs under its limit, and only while the page hears air. */
  const start = (press: PhonePress, button: string, run: (limit: AbortSignal) => Promise<{ sure: boolean; note?: string } | null>) => {
    if (!canSend() || !io.page().airKnown) return;
    const line = owner();
    if (presses.start(press, button, async (limit) => {
      const came = await io.verbs().under(limit, () => run(limit), '', line.hear);
      const unknown = came?.sure === false || (limit.aborted && (!came || !!came.note));
      if (unknown) line.unsure();
      else line.settled(came?.note);
      return unknown ? 'unknown' : 'settled';
    })) line.started();
  };

  /** The cues that are up, or that a Play from here is putting up, for an Out to name. */
  const upNow = (graphic?: string): Record<string, string> => {
    const up: Record<string, string> = Object.assign({}, ...marks().map((m) => (m.kind === 'play' && m.graphic && m.cueId ? { [m.graphic]: m.cueId } : m.up)));
    for (const [g, cue] of Object.entries(io.liveCue())) if (cue) up[g] = cue;
    return graphic === undefined ? up : up[graphic] ? { [graphic]: up[graphic] } : {};
  };

  return {
    play(cueId) {
      const page = io.page();
      const cue = page.cues.find((c) => c.id === cueId);
      const graphic = cue && page.graphicOf(cue);
      if (!cue || !graphic || !preparedCue(cue)) return;
      const judged = page.judge(cue);
      if (judged.held || judged.blocked || phoneTaking(marks(), page.takes, graphic) || io.liveCue()[graphic] === cueId) return;
      start({ kind: 'play', graphic, cueId, layer: page.sameLayer(graphic), label: cue.label }, '', async () => {
        const took = await io.verbs().takeGraphic(judged.cue, `Play ${cue.label}`, true);
        return took && { sure: took.ok || !took.uncertain, ...(took.ok ? {} : { note: took.note }) };
      });
    },
    bump(graphic, press, label, button) {
      start({ kind: 'card', graphic, label }, button, async () => {
        const done = await press();
        return { sure: done.outcome !== 'unknown', ...(done.outcome === 'accepted' ? {} : { note: done.note }) };
      });
    },
    values(sourceId, press) {
      start({ kind: 'values', graphic: valuesOf(sourceId), label: 'Show the new values' }, '', press);
    },
    out(graphic) {
      if (!canSend()) return;
      const line = owner();
      if (presses.stop({ kind: 'out', graphic, up: upNow(graphic), label: graphic }, async (slept) => {
        const went = await io.verbs().outGraphic(graphic, line.hear);
        const unknown = slept() || !!went.uncertain;
        if (unknown) line.unsure();
        else line.settled();
        return unknown ? 'unknown' : 'settled';
      })) line.started();
    },
    allOut() {
      if (!canSend()) return;
      const line = owner();
      // What came of it is on the note line, as on the production page, whatever was pressed since.
      presses.stop({ kind: 'all', graphic: null, up: upNow(), label: '' }, async (slept) => {
        await io.page().allOut();
        if (slept()) line.unsure();
        else line.allOutSaid();
        return slept() ? 'unknown' : 'settled';
      });
    },
  };
}
