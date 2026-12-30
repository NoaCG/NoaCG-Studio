// TWO CONTROLS FOR ONE THING. A button and a box can both change the same words on the graphic: "+1 min"
// and the box with the minutes, Goal and the score. Where the graphic keeps its own count of what the
// button did, the box goes on saying the old value, and the next Take puts that on air. Nothing in the
// code gives it away, so the graphic is run: every button that changes the same text as a box is pressed,
// before and after typing in that box, and each time the picture is compared with a fresh copy that was
// given the values the boxes then show. They must read the same.
//
// It knows no kind of graphic. What a press carries is the control model's answer (`pressSend`), and what
// a clock's box says is the production page's own (`programAndRemember`), so the values compared are the
// ones an operator sees.
//
// WHAT LOOKS LIKE THE FAULT AND IS NOT. A box can belong to one state of the graphic (the word before a
// match): once a button has left that state, typing in it changes nothing. Then only one thing is asked of
// it: when a press brings its text back, it must be the text that was typed. A text seen running by itself
// may be some seconds apart in two readings. And a state may add its own words to the box's ("2-1 FT").
//
// WHAT IT CANNOT SEE: a control that changes a colour, a place or a picture and no text (digits that roll
// on a strip among them); two buttons for one thing with no box; a checkbox; a box whose text comes only
// after a press or a step; a button that moves a running clock by 12 seconds or less;
// a button that only adds words to a box's text; what only shows with
// two operators or after an output reloads; and whether the order that agrees is the one the operator
// wanted. A button that shows the box's value another way (20C as 68F) is reported, and may be meant so.
// A clock drawn in parts, a graphic none of whose boxes changes a text on the first Take, texts that could
// not be paired, and a check that ran out of time, are said to be not checked whole.

import type { SpxField, SpxTemplate } from '../model/types';
import { composeDocument } from '../preview/composeDocument';
import { DRIVEN_CLOCK, withFirst } from '../preview/drivenClock';
import { clockSpecsFrom, heldClockData, programAndRemember, type ClockSpecs } from '../control/airState';
import { eventButtons, pressSend, type ControlButton } from '../control/controlModel';
import { clockFieldsOf, clockValueAt, plainClockValue, speakingClockAt } from '../control/matchClockWire';
import { NO_AIR, type AirPart } from '../control/playoutSession';
import type { ControlSendItem } from '../control/hostedControl';
import { collectLeaves } from '../validation/runtimeBench';
import type { ValidationIssue } from '../validation/validateTemplate';

export const TWO_CONTROLS = 'controls-disagree';

export interface TwoControls {
  warnings: ValidationIssue[];
  /** Why the graphic, or a part of it, was not checked. Null: all of it was. */
  notChecked: string | null;
}

type Values = Record<string, string>;
/** One thing an operator does. `type`: a new value in a box, and Update. */
type Act = { type: Values } | { press: ControlButton } | { wait: number } | 'outAndTake';
/** What is on screen after some acts, and what the boxes then say. */
interface Look {
  texts: Record<string, string>;
  state: string;
  /** Whether the first Take brought it on air. */
  onAir: boolean;
  boxes: Values;
}

/** How long the whole check may take. */
const BUDGET_MS = 8_000;
/** How long the graphic is left to settle after an Update, a press, and a Take or an Out. */
const SETTLE = { update: 700, event: 1200, play: 3500, stop: 3500 } as const;
/** Two readings of one clock may be this far apart: the time the acts themselves took. */
const CLOCK_SLACK_S = 12;
/** How many other buttons are tried to make a press possible, or to bring a box's text back. */
const MAX_OTHERS = 8;
/** The graphic's name on this check's own wire. */
const G = 'graphic';

interface GraphicWindow extends Window {
  __advance(ms: number): void;
  Date: DateConstructor;
  update?(data: string): void;
  play?(): void;
  noacgDispatch?(event: string, payload?: Values): void;
  noacgEventAt?: number;
  noacgMachineState?(): { groups: Record<string, string> };
}

const seconds = (text: string): number | null => {
  const m = /^(?:(\d+):)?(\d{1,3}):(\d\d)(?:\.\d+)?$/.exec(text);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

/** The numbers and times in a text, and the text without them: "Back in 4:59" is 299 and "Back in #". */
const NUMBERS = /\d+(?:[:.]\d+)*/g;
const numbers = (text: string) => (text.match(NUMBERS) ?? []).map((n) => seconds(n.replace(/^(\d{1,3})\.(\d\d)$/, '$1:$2')) ?? parseFloat(n));
const words = (text: string) => text.replace(NUMBERS, '#');

/** Whether `text` is `part` with words added: "2-1 FT" and "2-1", never "1 500" and "500". */
const holds = (text: string, part: string) => part !== '' && ` ${text} `.includes(` ${part} `) && !/\d/.test(` ${text} `.replace(` ${part} `, ''));

/** Another value for the box, as an operator could type it, or null for a box that is not typed in. */
function another(f: SpxField, was: string, step = 2): string | null {
  if (f.ftype === 'dropdown') return f.items?.find((item) => String(item.value) !== was)?.value ?? null;
  if (f.ftype !== 'number' && f.ftype !== 'textfield' && f.ftype !== 'textarea') return null;
  if (/^-?\d+$/.test(was.trim()) || f.ftype === 'number') return String((parseFloat(was) || 0) + step);
  if (f.ftype === 'textarea') return was.trim() ? was.replace(/(\S)(\s*(?:\n|$))/, '$1Q$2') : 'Q';
  const time = seconds(was.trim());
  if (time === null) return `${was}Q`;
  return `${Math.floor((time + 120) / 60)}:${String(time % 60).padStart(2, '0')}`;
}

/** What is known of the elements of one copy: their names, and the wrapper a text goes by. */
interface Known {
  names: WeakMap<Element, string>;
  tops: WeakMap<Element, Element>;
}

/**
 * Gives each element the name it keeps in this copy: its id, or its first class (the later
 * ones tell its state) and its place among those of that class. Named after the first Take, so that a class or an element a press adds renames nothing.
 */
function nameAll(win: Window, names: WeakMap<Element, string>): void {
  const all = [...win.document.body.querySelectorAll('*')];
  const taken = new Set(all.map((el) => names.get(el)));
  const seen = new Map<string, number>();
  for (const el of all) {
    const had = names.get(el);
    const kind = had?.replace(/ \d+$/, '') ?? (el.id || el.classList[0] || el.tagName);
    let nth = (seen.get(kind) ?? 0) + 1;
    seen.set(kind, nth);
    if (had) continue;
    // One drawn anew in the place of another takes its name; one put in between gets a new one.
    while (taken.has(`${kind} ${nth}`)) nth += 1;
    taken.add(`${kind} ${nth}`);
    names.set(el, `${kind} ${nth}`);
  }
}

/** What a viewer reads, by element. A line drawn one character at a time (rolling digits) is one text, also while it has one digit. */
function textsOf(win: Window, { names, tops }: Known): Record<string, string> {
  nameAll(win, names);
  const own = (el: Element) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').trim();
  const texts: Record<string, string> = {};
  for (const leaf of collectLeaves(win)) {
    let el: Element = leaf;
    let text = own(leaf);
    if (!text) continue;
    const line = leaf.parentElement;
    if (text.length === 1 && line && line.children.length > 1 && [...line.children].every((c) => !c.id && (c.textContent ?? '').trim().length <= 1)) {
      el = line;
      text = (line.textContent ?? '').replace(/\s+/g, '');
    }
    // A text alone in its wrapper goes by the wrapper, and keeps doing so when a press puts something beside it.
    let top = tops.get(el);
    if (!top) {
      top = el;
      while (!top.id && top.parentElement && top.parentElement !== win.document.body && top.parentElement.children.length === 1 && !own(top.parentElement)) top = top.parentElement;
      tops.set(el, top);
    }
    texts[names.get(top)!] = text;
  }
  return texts;
}

/** One copy of the graphic, off screen, on a clock that is moved by hand. */
async function mount(template: SpxTemplate, html: string, ends: number): Promise<HTMLIFrameElement> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  const { width, height } = template.resolution;
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none;z-index:-1;`;
  await new Promise<void>((resolve, reject) => {
    // A page that never finishes loading must not hold the whole validation.
    const late = setTimeout(() => {
      frame.remove();
      reject(new OutOfTime());
    }, Math.max(0, ends - performance.now()));
    frame.onload = () => {
      clearTimeout(late);
      resolve();
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
  return frame;
}

/** What each clock's box says now, as the production page writes it. */
function clocksRead(air: AirPart, specs: ClockSpecs, now: number): Values {
  const held = heldClockData({}, G, air, specs) ?? {};
  const pair = specs.pairs.get(G);
  const out: Values = {};
  for (const [field, value] of Object.entries(held)) {
    const clock = [specs.clocks.get(G), ...(specs.declared?.get(G) ?? [])].find((c) => c?.field === field);
    out[field] = clock ? clockValueAt(value, clock.countsDown, now, clock.stopsAt)
      : pair && (field === pair.fieldA || field === pair.fieldB) ? speakingClockAt(value, now)
        : plainClockValue(value);
  }
  return out;
}

/**
 * Every button and box that change the same text and do not agree, one finding a box.
 *
 * `budgetMs`: what the check may take. A graphic with many buttons that needs more is reported as not
 * checked whole, with what was found until then.
 */
export async function twoControlFindings(template: SpxTemplate, { budgetMs = BUDGET_MS }: { budgetMs?: number } = {}): Promise<TwoControls> {
  const buttons = eventButtons(template.js).filter((b) => b.event && !b.typed);
  const boxes = template.fields.filter((f) => f.field && another(f, String(f.value ?? '')) !== null);
  if (buttons.length === 0 || boxes.length === 0) return { warnings: [], notChecked: null };

  const ends = performance.now() + budgetMs;
  const specs = clockSpecsFrom([{ key: G, html: template.html, js: template.js }]);
  const clocks = clockFieldsOf(specs.clocks.get(G), specs.pairs.get(G), specs.declared?.get(G));
  // Only words are read, and an embedded font is most of what a fresh copy takes to load.
  const html = withFirst(composeDocument(template).replace(/@font-face\s*\{[^}]*\}/g, ''), `<script>window.__creeps = true;</script>${DRIVEN_CLOCK}`);
  const looks = new Map<string, Promise<Look>>();

  /** Which numbers of a text were seen running by themselves: only these may be some seconds apart. */
  const running = new Map<string, Set<number>>();
  const reads = (key: string, a: string, b: string): boolean => {
    if (a === b) return true;
    const runs = running.get(key);
    if (!runs || words(a) !== words(b)) return false;
    const other = numbers(b);
    return numbers(a).every((n, i) => n === other[i] || (runs.has(i) && Math.abs(n - other[i]) <= CLOCK_SLACK_S));
  };
  /** The texts that stand in both looks and read differently. */
  const changed = (a: Look, b: Look): string[] => Object.keys(a.texts).filter((key) => key in b.texts && !reads(key, a.texts[key], b.texts[key]));

  /** A fresh copy, taken with `start`, and then the acts. */
  const run = async (start: Values, acts: Act[]): Promise<Look> => {
    if (performance.now() > ends) throw new OutOfTime();
    const frame = await mount(template, html, ends);
    try {
      const win = frame.contentWindow as GraphicWindow;
      const wait = (ms: number) => {
        for (let left = ms; left > 0; left -= 500) {
          if (performance.now() > ends) throw new OutOfTime();
          win.__advance(Math.min(500, left));
        }
      };
      let air = NO_AIR;
      let values = { ...start };
      const send = (msg: ControlSendItem['msg']) => {
        const ran = programAndRemember(air, [{ graphic: G, msg }], specs, win.Date.now());
        air = msg.t === 'play' ? { ...ran.air, liveCue: { [G]: 'cue' } } : msg.t === 'stop' ? { ...ran.air, liveCue: {} } : ran.air;
        for (const { msg: own } of ran.out) {
          try {
            if (own.t === 'update') win.update?.(JSON.stringify(own.data));
            else if (own.t === 'play') win.play?.();
            else if (own.t === 'stop') win.stop();
            else if (own.t === 'event') {
              win.noacgEventAt = own.at;
              win.noacgDispatch?.(own.event, own.payload);
            }
          } catch {
            /* a graphic that throws moves nothing here; the bench names the error */
          }
        }
        wait(SETTLE[msg.t as keyof typeof SETTLE]);
      };
      const take = () => {
        send({ t: 'update', data: values });
        send({ t: 'play' });
      };
      const main = () => Object.values(win.noacgMachineState?.().groups ?? {})[0];
      const off = main();
      take();
      const onAir = off === undefined || main() !== off;
      const known: Known = { names: new WeakMap(), tops: new WeakMap() };
      textsOf(win, known);
      for (const act of acts) {
        if (act === 'outAndTake') {
          send({ t: 'stop' });
          take();
        } else if ('press' in act) {
          const { payload, fields } = pressSend(act.press, {}, (key) => values[key]);
          values = { ...values, ...fields };
          send({ t: 'event', event: act.press.event, ...(payload ? { payload } : {}) });
        } else if ('wait' in act) wait(act.wait);
        else {
          values = { ...values, ...act.type };
          send({ t: 'update', data: values });
        }
      }
      const texts = textsOf(win, known);
      const seen: Look = {
        texts,
        onAir,
        state: JSON.stringify(win.noacgMachineState?.().groups ?? {}),
        boxes: { ...values, ...clocksRead(air, specs, win.Date.now()) },
      };
      wait(2000);
      const later = textsOf(win, known);
      wait(2000);
      const last = textsOf(win, known);
      for (const [key, text] of Object.entries(texts)) {
        if (!(key in later && key in last) || words(text) !== words(later[key]) || words(text) !== words(last[key])) continue;
        const [one, two, three] = [text, later[key], last[key]].map(numbers);
        one.forEach((n, i) => {
          if (n !== two[i] && two[i] !== three[i]) running.set(key, (running.get(key) ?? new Set()).add(i));
        });
      }
      return seen;
    } finally {
      frame.remove();
    }
  };
  const look = (start: Values, acts: Act[] = []): Promise<Look> => {
    const key = JSON.stringify([start, acts.map((act) => (act === 'outAndTake' ? act : 'press' in act ? act.press.event : 'type' in act ? act.type : act.wait))]);
    let had = looks.get(key);
    if (!had) looks.set(key, (had = run(start, acts)));
    return had;
  };

  /** Per box: the buttons that disagree with it, and the first case found. */
  const found = new Map<string, { box: SpxField; buttons: Set<string>; how: string }>();

  let unlike: string | null = null;
  const checkFrom = async (base: Values): Promise<void> => {
    const rest = await look(base);
    if (!rest.onAir || Object.keys(rest.texts).length === 0) throw new NotShown();
    const resent = await look(base, [{ type: {} }]);
    const shows: { box: SpxField; typed: Values; texts: string[] }[] = [];
    for (const box of boxes) {
      // The larger step is for a number that runs: a small one is lost in the time that passes.
      for (const value of new Set([another(box, base[box.field]), another(box, base[box.field], 60)])) {
        if (value === null) continue;
        const typed = { [box.field]: value };
        const texts = changed(resent, await look(base, [{ type: typed }]));
        if (texts.length === 0) continue;
        shows.push({ box, typed, texts });
        break;
      }
    }
    if (shows.length === 0) throw new NotShown();

    // The first order of every button, then the second of every button: a check that runs out of time
    // has then tried the commonest fault (the press alone) on all of them.
    const tries: { press: ControlButton; box: SpxField; acts: Act[]; keys: string[]; round: number }[] = [];
    for (const press of buttons) {
      const others = buttons.filter((b) => b !== press).slice(0, MAX_OTHERS);
      // A press the graphic refuses at first is tried after another one ("Resume" after "Pause").
      let acts: Act[] = [{ press }];
      let after = await look(base, acts);
      let moved = changed(rest, after);
      if (moved.length === 0 && after.state === rest.state) {
        for (const first of others) {
          const one = await look(base, [{ press: first }]);
          const both = await look(base, [{ press: first }, { press }]);
          if (one.state === both.state && changed(one, both).length === 0) continue;
          acts = [{ press: first }, { press }];
          after = both;
          moved = changed(one, both);
          break;
        }
      }
      for (const { box, typed, texts } of shows) {
        const shared = texts.filter((key) => moved.includes(key));
        if (shared.length === 0) continue;
        const live = changed(after, await look(base, [...acts, { type: typed }])).filter((key) => shared.includes(key));
        const cases: { acts: Act[]; keys: string[] }[] = [];
        if (live.length > 0) {
          for (const order of [acts, [...acts, { type: typed }], [{ type: typed }, ...acts], [...acts, 'outAndTake']] as Act[][]) cases.push({ acts: order, keys: live });
        } else {
          for (const back of others) {
            const again = await look(base, [...acts, { press: back }]);
            const keys = shared.filter((key) => key in rest.texts && key in again.texts && reads(key, again.texts[key], rest.texts[key]));
            if (keys.length > 0) cases.push({ acts: [{ type: typed }, ...acts, { press: back }], keys });
          }
        }
        cases.forEach((one, round) => tries.push({ press, box, ...one, round }));
      }
    }
    // A state that adds its own words to the box's ("2-1 FT") still shows what the box says.
    const same = (key: string, a: string, b: string) => reads(key, a, b) || holds(a, b);
    for (const { press, box, acts, keys } of tries.sort((a, b) => a.round - b.round)) {
      if (found.get(box.field)?.buttons.has(press.label)) continue;
      const shown = await look(base, acts);
      const said = await look(shown.boxes);
      const off = keys.find((key) => key in shown.texts && key in said.texts && !same(key, shown.texts[key], said.texts[key]));
      if (keys.some((key) => (key in shown.texts) !== (key in said.texts))) unlike ??= `the text of "${box.title || box.field}" was not on both pictures when "${press.label}" was tried`;
      if (off === undefined) continue;
      // A text that changes with time by itself (lines shown in turn) is what a fresh copy shows as late.
      const late = await look(shown.boxes, [{ wait: acts.reduce((ms, act) => ms + (act === 'outAndTake' ? SETTLE.stop + SETTLE.update + SETTLE.play : 'press' in act ? SETTLE.event : SETTLE.update), 0) }]);
      if (off in late.texts && same(off, shown.texts[off], late.texts[off])) continue;
      // A clock drawn in parts ("4" and "59", "4 min 59 s"): its minutes were not seen moving, and say nothing.
      const [a, b, c] = [shown, said, await look(base, [...acts, { wait: 65_000 }])].map((l) => numbers(l.texts[off] ?? ''));
      if (a.length === b.length && a.length === c.length && a.some((n, i) => n !== b[i] && n !== c[i] && !running.get(off)?.has(i))) {
        unlike ??= `"${box.title || box.field}" and "${press.label}" change a clock that is drawn in parts`;
        continue;
      }
      // Picked at random, or fetched: no two runs agree, so this one says nothing.
      if (changed(shown, await run(base, acts)).includes(off)) continue;
      const at = found.get(box.field) ?? { box, buttons: new Set<string>(), how: told(acts, box, shown, said, off) };
      at.buttons.add(press.label);
      found.set(box.field, at);
    }
  };

  const base = Object.fromEntries(template.fields.filter((f) => f.field).map((f) => [f.field, String(f.value ?? '')]));
  // A start time that is filled in can stand before the length beside it, so look once more without it.
  const times = boxes.filter((f) => f.ftype === 'textfield' && !clocks.includes(f.field) && /^\d{1,2}[:.]\d\d$/.test(base[f.field]));
  let notChecked: string | null = null;
  try {
    await checkFrom(base);
    if (times.length > 0) {
      // Nothing shown without it is no fault: everything was read with it.
      await checkFrom({ ...base, ...Object.fromEntries(times.map((f) => [f.field, ''])) }).catch((error) => {
        if (!(error instanceof NotShown)) throw error;
      });
    }
  } catch (error) {
    if (error instanceof NotShown) notChecked = 'no box changed a text that its first Take shows';
    else if (error instanceof OutOfTime) notChecked = `it did not finish in ${Math.round(budgetMs / 1000)} seconds, so some buttons and boxes were not tried together`;
    else throw error;
  }
  return { warnings: [...found.values()].map(finding), notChecked: notChecked ?? unlike };
}

class OutOfTime extends Error {}
class NotShown extends Error {}

const quoted = (names: Iterable<string>) => [...names].map((name) => `"${name}"`).join(', ');

/** What was done, what the picture then shows and what the box says. */
function told(acts: Act[], box: SpxField, shown: Look, said: Look, key: string): string {
  const title = box.title || box.field;
  const steps = acts.map((act) => (act === 'outAndTake' ? 'Out and Take' : 'press' in act ? `"${act.press.label}"` : 'wait' in act ? 'a wait' : `${act.type[box.field]} typed in "${title}"`));
  return `After ${steps.join(', then ')} the graphic shows "${shown.texts[key]}", but the box says "${shown.boxes[box.field]}", which shows "${said.texts[key]}".`;
}

const finding = ({ box, buttons, how }: { box: SpxField; buttons: Set<string>; how: string }): ValidationIssue => ({
  rule: TWO_CONTROLS,
  message:
    `${quoted(buttons)} and the box "${box.title || box.field}" change the same text, but they do not agree. ${how} ` +
    `Let the button change the box's own value ("adjust" or "set" on "${box.field}" in machine.controls) and show that, or keep only one of the two.`,
});
