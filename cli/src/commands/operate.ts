// `noacg operate` - an agent plays a REHEARSAL of a production the user has open in NoaCG Studio, or
// a published one ON AIR.
//
//   ask "<name>" [--on-air]   the user presses Allow on the production page; then the presses below work
//   (nothing)      how it stands: the cues, what is on, and the controls of what is on
//   take | retake | update | next | out <cue or, in a practice, folder>, action <graphic> <control> [value], all-out, stop
//   take | retake | update <cue> --set <field>=<text>   in a practice only: the page forgets it as the practice ends
//
// It talks to `/api/me/operate`, which only asks, presses and stops: nothing here can allow. A press
// says which revision of the cue or control was read, kept beside the login from the last time this
// machine showed how it stands, so an edit the agent has not seen is refused rather than aired.
// One exception, never on air: `action` on a graphic whose cue this agent has just taken reads the
// controls of that graphic by itself, since those it read before are of an earlier cue, or of none.
//
// ON AIR IS ASKED FOR IN SO MANY WORDS, and every press says whether it is meant for air, as this machine
// last read the pass to be. A press made for a rehearsal therefore never runs on air.
//
// A PRESS IS NEVER SENT AGAIN BY THIS COMMAND. An answer that did not come may still be a press that
// ran, so it is reported as not known, with what to do about it.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { credentialsDir, noacgUrl } from '../config.js';
import { ApiError, explainFailure, getAsAgent, postAsAgent, resolveKey } from '../auth.js';
import { EXIT_FINDINGS, EXIT_OK, flagBool, flagList, flagString, refuseBareFlags, UsageError, type Out, type ParsedArgs } from '../output.js';

export interface OperateCue {
  id: string;
  label: string;
  graphic?: string;
  /** Set for a cue an agent cannot play: a server item or a device cue. */
  kind?: string;
  on?: boolean;
  rev?: string;
  timed?: boolean;
  /** Its texts now, by field id and title, or why the page did not give them. An older page gives neither. */
  texts?: Record<string, string>;
  untold?: string;
}

export interface OperateControl {
  graphic: string;
  id: string;
  label: string;
  cue: string;
  rev: string;
  options?: string[];
  args?: 'step' | 'json';
  blocked?: string;
}

export interface OperateState {
  cues: OperateCue[];
  onAir: Array<{ graphic: string; cue: string; /** On air: another once somebody else moved the graphic. */ step?: string; texts?: Record<string, string>; untold?: string }>;
  controls: OperateControl[];
  /** Only on air: whether the page hears what is on air, and whether any output that could show it reports. */
  air?: { known: boolean; output: boolean };
  /** Only when the page practises: nothing reaches any equipment there, so clips, device cues and folders
   *  can be pressed too. */
  practice?: OperatePractice;
}

interface OperatePractice {
  folders: Array<{ id: string; label: string; mode: 'manual' | 'through' | 'together'; rev: string; cues: string[]; on?: boolean; next?: string }>;
  rows: Array<{ n: number; at: string; cue: string; to: string; what: string; refused?: string; notes?: string[] }>;
  open: string[];
  untried: string[];
  /** The page takes values with a press. An older one would run the press without them. */
  values?: boolean;
}

interface Standing {
  status: 'none' | 'asked' | 'allowed' | 'ended';
  reason?: string;
  /** Whether a production page answered in the last seconds. */
  page?: boolean;
  /** The pass is for the published production, not a rehearsal. */
  air?: boolean;
  state?: OperateState;
  press?: { n: number; outcome: string | null; note: string; label: string } | null;
}

interface Remembered {
  id: string;
  name: string;
  /** What the pass was for when it was last read. */
  air?: boolean;
  /** Without texts: they are the user's, and only the ids and revisions are needed for a press. */
  state?: OperateState;
  /** When this machine last sent a press. */
  pressedAt?: number;
  /** Not on air: the cue it has taken on a graphic since it last read that graphic's controls. */
  taken?: Record<string, string>;
}

const VERBS = ['take', 'retake', 'update', 'next', 'out'];
const SETTING = ['take', 'retake', 'update'];
/** With the press around it inside the 16 KB the database takes. */
const VALUES_BYTES = 12_000;
const ALLOW_WAIT_MS = 120_000;
const PRESS_WAIT_MS = 12_000;
/** On air the page can need 2 seconds to fetch the press and 8 to give it up, and tells of it after. */
const AIR_PRESS_WAIT_MS = 20_000;
/** A graphic takes a moment to act on a press, and the page a moment to tell. */
const SETTLE_MS = 2_000;
/** A graphic just taken can need another moment before its controls are told. */
const CONTROL_READS = 3;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ENDED: Record<string, string> = {
  stopped: 'The user pressed Stop. What was on stays on. Do not ask again unless they want you to.',
  refused: 'The user did not allow it.',
  agent: 'You stopped.',
  published: 'The production was published, which ends a rehearsal. What is pressed now goes on air: ask with --on-air only if the user wants that.',
  unpublished: 'The production is no longer published, so nothing of it is on air.',
  key: 'The key you asked with no longer works.',
  access: 'You or the person who allowed it can no longer open the production.',
  lapsed: 'Nobody pressed Allow within 10 minutes.',
  idle: 'There was no press for a day.',
  'page-gone': 'The production was not open on any page for 15 minutes.',
};
const PRACTICE_FIRST = 'Values can be given only in a practice, where nothing is saved. Ask the user to press Setup, Practice on the production page, then ask again.';
const askAgain = (name: string) => `Ask with \`noacg operate ask "${name}"\`.`;

/** Which agent runs this command, for the person who allows it: only shown, and none unless exactly one is
 *  recognised. An agent started by another carries the marks of both. */
export function askingAgent(env: Record<string, string | undefined> = process.env): string | undefined {
  const marks = { claude: env.CLAUDECODE, codex: env.CODEX_THREAD_ID, antigravity: env.ANTIGRAVITY_AGENT };
  const found = Object.entries(marks).filter(([, mark]) => mark);
  // AGENT is another agent's own mark. Amp sets Claude Code's beside it.
  return found.length === 1 && !env.AGENT ? found[0][0] : undefined;
}

// ── What this machine last showed ───────────────────────────────────────────────────────────

const file = () => path.join(credentialsDir(), 'operate.json');
async function readAll(): Promise<Record<string, Remembered>> {
  try {
    const raw: unknown = JSON.parse(await fs.readFile(file(), 'utf8'));
    return raw && typeof raw === 'object' ? (raw as Record<string, Remembered>) : {};
  } catch {
    return {};
  }
}
async function remember(origin: string, value: Remembered): Promise<void> {
  const all = { ...(await readAll()), [origin]: value };
  await fs.mkdir(path.dirname(file()), { recursive: true, mode: 0o700 });
  await fs.writeFile(file(), JSON.stringify(all), { mode: 0o600 });
}

const withoutTexts = (state: OperateState): OperateState => ({
  ...state,
  cues: state.cues.map(({ texts: _texts, ...cue }) => cue),
  onAir: state.onAir.map(({ texts: _texts, ...on }) => on),
  ...(state.practice ? { practice: { ...state.practice, rows: [] } } : {}),
});

// ── Words ───────────────────────────────────────────────────────────────────────────────────

const UNTOLD: Record<string, string> = {
  room: 'its texts are in `noacg productions`',
  typed: 'its data is typed and not shown here',
  live: 'its texts follow live data',
};
const textsText = ({ texts, untold }: { texts?: Record<string, string>; untold?: string }) =>
  // The database keeps an object's keys by length, not in the order of the fields.
  Object.entries(texts ?? {}).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([field, value]) => `${field}: "${value}"`).join(', ') || (UNTOLD[untold ?? ''] ?? '');

const FOLDER_MODES = { manual: 'one cue at each take or next', through: 'plays its clips one after another', together: 'starts all of its cues' } as const;

/** What the practice came to: what would have been sent, what is still open and what nobody tried. */
function practiceLines(p: OperatePractice, labelOf: ReadonlyMap<string, string>): string[] {
  return [
    p.rows.length ? 'Would have been sent, the newest last. It does not say that a device, a file or a button is there:' : 'Nothing would have been sent yet.',
    ...p.rows.map((r) => `- ${r.at.slice(11, 19)} ${[r.cue, r.to, r.what].filter(Boolean).join(' | ')}${r.refused ? ` | refused: ${r.refused}` : ''}${r.notes?.length ? ` | ${r.notes.join(', ')}` : ''}`),
    ...(p.open.length ? ['Not ready, for the user to do:', ...p.open.map((o) => `- ${o}`)] : []),
    p.untried.length ? `Not tried yet: ${p.untried.map((id) => `"${labelOf.get(id) ?? id}"`).join(', ')}` : 'Every cue was tried.',
  ];
}

/** How it stands, as text. Pure. */
export function standingText(name: string, s: Standing): string {
  if (s.status === 'none') return `You have not asked to operate "${name}". ${askAgain(name)}`;
  if (s.status === 'ended') return `You no longer operate "${name}". ${ENDED[s.reason ?? ''] ?? ''}`.trim();
  if (s.status === 'asked') return `Waiting: the user has to press Allow on the open production page of "${name}".`;
  const practice = s.state?.practice;
  const air = s.air === true;
  const lines = [air ? `You operate "${name}" ON AIR: viewers see what you press.` : practice ? `You operate a practice of "${name}": every cue can be pressed, and nothing reaches any equipment.${practice.values ? ' Give a cue a value for this practice with --set, such as update "<cue>" --set f3=38.42.' : ''}` : `You operate "${name}", as a rehearsal: nothing goes on air. To try the whole show, or to give values, the user presses Setup, Practice first and you ask again.`];
  if (!s.page) {
    lines.push(
      air
        ? 'The page where the user pressed Allow does not answer now, and no other page takes over on air. Ask them to bring that tab back. If it is gone, run `noacg operate stop`, ask again with --on-air, and they press Allow where they are.'
        : 'No open production page answers now. Ask the user to open the production.',
    );
  }
  if (!s.state) return lines.join('\n');
  const { cues, onAir, controls } = s.state;
  const labelOf = new Map(cues.map((c) => [c.id, c.label]));
  if (s.state.air && !s.state.air.known) lines.push('The page has lost its live link, so what is on may have changed since. Only out and all-out work until it is back. Tell the user if it lasts.');
  if (s.state.air && !s.state.air.output) lines.push('No output answers, so viewers may see none of this. Tell the user to check that the output is open in the playout program.');
  lines.push(onAir.length ? 'On:' : s.state.air && !s.state.air.known ? 'No graphic was on when the page last knew.' : 'No graphic is on.');
  for (const g of onAir) {
    const showing = textsText(g);
    lines.push(`- ${g.graphic} with "${labelOf.get(g.cue) ?? 'a cue that is gone'}"${showing && `${g.texts ? ', showing ' : ', '}${showing}`}`);
  }
  lines.push(cues.length ? 'Cues:' : 'Cues: none');
  cues.forEach((c, i) => {
    const what = c.kind ? (practice ? c.kind : `${c.kind}, not for an agent`) : (c.graphic ?? 'a graphic that is no longer in the production');
    lines.push(`${i + 1}. ${c.label || '(no label)'} [${c.id}], ${what}${c.on ? ', on' : ''}${c.timed ? ', goes off by itself' : ''}${textsText(c) && `${c.texts ? ': ' : ', '}${textsText(c)}`}`);
  });
  if (practice?.folders.length) lines.push('Folders. Take or next a folder instead of its cues to run it as the show does:');
  for (const f of practice?.folders ?? []) {
    lines.push(`- ${f.label || '(no name)'} [${f.id}], ${FOLDER_MODES[f.mode]}${f.on ? ', on' : ''}${f.next ? `, next: "${labelOf.get(f.next) ?? 'a cue that is gone'}"` : ''}: ${f.cues.map((id) => `"${labelOf.get(id) ?? 'a cue that is gone'}"`).join(', ')}`);
  }
  if (controls.length) lines.push(practice ? 'Controls of what is on. What they change is forgotten when the practice ends, so nothing has to be set back:' : `Controls of what is on. What they change, such as a score or an answer, stays in the cue or the production’s data ${air ? 'after the show' : 'after the rehearsal'}:`);
  for (const c of controls) {
    const value = c.options ? ` <${c.options.join(' | ')}>` : c.args === 'step' ? ' <1 | -1>' : c.args === 'json' ? ' (its cue’s arguments, or --args <json>)' : '';
    lines.push(`- "${c.graphic}" ${c.id}${value}: ${c.label}${c.blocked ? `, not now: ${c.blocked}` : ''}`);
  }
  if (practice) lines.push(...practiceLines(practice, labelOf));
  return lines.join('\n');
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The one cue a word names: its id, else its label when no other cue has it. Pure. */
export function pickCue(cues: OperateCue[], wanted: string): OperateCue | string {
  const byId = cues.find((c) => c.id === wanted);
  if (byId) return byId;
  const named = cues.filter((c) => same(c.label, wanted));
  if (named.length === 1) return named[0];
  return named.length ? `Several cues are named "${wanted}". Name one by id: ${named.map((c) => c.id).join(', ')}.` : `No cue "${wanted}" in what you last read. \`noacg operate\` lists them.`;
}

/** The database's words for a press no page fetched in time (0182 `agent_presses_settle`): it never left. */
const NOT_FETCHED = 'the page did not take it in time';
const NOTHING_RAN = 'Nothing ran. Look with `noacg operate`, then press again if it is still wanted.';

/** Where a value for a plain control comes from, and in a practice how to give it. The page does not say
 *  whether the control sends a field at all, so neither does this. Pure. */
export function controlValues(state: OperateState | undefined, control: OperateControl): string {
  const cue = state?.practice?.values ? state.cues.find((c) => c.id === control.cue) : undefined;
  if (!cue) return 'If it sends a field of its cue, that is the value it takes.';
  const name = cue.label && !cue.label.includes('"') && typeof pickCue(state!.cues, cue.label) !== 'string' ? cue.label : cue.id;
  return `If it sends a field of its cue, change that first: \`noacg operate update "${name}" --set <field>=<text>\`. Then press it.`;
}

/** The control a graphic and a word name, with the arguments a value stands for. `list`: name the
 *  graphic's controls when none fits. Pure. */
export function pickControl(controls: OperateControl[], graphic: string, wanted: string, value: string | undefined, json: string | undefined, state?: OperateState, list = false): { control: OperateControl; args: Record<string, unknown> } | string {
  const of = controls.filter((c) => same(c.graphic, graphic));
  if (!of.length) return `"${graphic}" was not on, or has no controls, in what you last read. \`noacg operate\` lists them.`;
  const named = of.filter((c) => c.id === wanted);
  const found = named.length ? named : of.filter((c) => same(c.label, wanted));
  if (found.length !== 1) return found.length ? `Several controls of "${graphic}" are named "${wanted}". Name one by id: ${found.map((c) => c.id).join(', ')}.` : `No control "${wanted}" on "${graphic}". ${list ? `It has: ${of.map((c) => `"${c.label}" [${c.id}]`).join(', ')}.` : '`noacg operate` lists them.'}`;
  const control = found[0];
  const plain = !control.options && !control.args;
  if (json !== undefined) {
    if (control.args !== 'json') return `"${control.label}" takes no --args. ${plain ? controlValues(state, control) : `Give it ${control.options ? `one of: ${control.options.join(', ')}` : '1 or -1'}, without --args.`}`;
    try {
      const args: unknown = JSON.parse(json);
      if (args && typeof args === 'object' && !Array.isArray(args)) return { control, args: args as Record<string, unknown> };
    } catch {
      /* said below */
    }
    return '--args is not a JSON object.';
  }
  if (control.options) return value !== undefined && control.options.includes(value) ? { control, args: { option: value } } : `"${control.label}" needs one of: ${control.options.join(', ')}.`;
  if (control.args === 'step') return value === '1' || value === '+1' || value === '-1' ? { control, args: { delta: Number(value) } } : `"${control.label}" needs 1 or -1.`;
  return value === undefined ? { control, args: {} } : `"${control.label}" takes no value${plain ? `. ${controlValues(state, control)}` : ', only --args <json>.'}`;
}

/** What was read of a graphic this agent has taken: its controls, or why nothing is pressed. `wait` when
 *  another read may still bring them. Pure. */
export function controlsOfTaken(held: { name: string; state?: OperateState }, graphic: string, cue: string, now: Standing): { controls: OperateControl[] } | { why: string; wait?: boolean } {
  const look = 'Look with `noacg operate`, then press again if it is still wanted.';
  if (now.status !== 'allowed') return { why: standingText(held.name, now) };
  if (now.air) return { why: `This production is on air now, and you read a rehearsal. ${look}` };
  if (!now.page) return { why: `No open production page answers now. Ask the user to open the production. ${look}` };
  if (!now.state) return { why: `The page has not told how it stands. ${look}`, wait: true };
  if (!now.state.practice !== !held.state?.practice) return { why: `A practice has started or ended since you last looked. ${look}` };
  const up = now.state.onAir.find((on) => on.graphic === graphic)?.cue;
  if (!up) return { why: `"${graphic}" is not on. ${look}`, wait: true };
  if (up !== cue) {
    const label = now.state.cues.find((c) => c.id === up)?.label;
    return { why: `"${graphic}" shows ${label ? `"${label}"` : 'another cue'} now, not the cue you took. ${look}`, wait: true };
  }
  const controls = now.state.controls.filter((c) => c.graphic === graphic && c.cue === cue);
  return controls.length ? { controls } : { why: `"${graphic}" has no controls with the cue you took. ${look}`, wait: true };
}

/** The texts of `--set <field>=<text>`, by field id. Pure. */
export function readSets(sets: string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const set of sets) {
    const at = set.indexOf('=');
    const field = set.slice(0, at).trim();
    if (at < 0 || !field) throw new UsageError(`--set expects <field>=<text>, such as --set f3=38.42, got "${set}".`);
    if (Object.hasOwn(values, field)) throw new UsageError(`--set names ${field} twice.`);
    values[field] = set.slice(at + 1);
  }
  if (Buffer.byteLength(JSON.stringify(values)) > VALUES_BYTES) throw new UsageError('The values are too long for one press. Give them in two.');
  return values;
}

function failure(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.failure.status === 404 && e.failure.message === 'Not found') return 'This NoaCG cannot let an agent operate a production yet.';
    return e.failure.status === 401 || e.failure.status === 429 ? explainFailure(e.failure) : e.failure.message;
  }
  return e instanceof Error ? e.message : String(e);
}

// ── The command ─────────────────────────────────────────────────────────────────────────────

export async function runOperate(args: ParsedArgs, out: Out): Promise<number> {
  const verb = args._[1] ?? 'show';
  const words = args._.slice(2);
  if (![...VERBS, 'show', 'ask', 'action', 'all-out', 'stop'].includes(verb)) throw new UsageError(`noacg operate has no "${verb}". Use ask, take, retake, update, next, out, action, all-out or stop.`);
  if (verb === 'ask' && !words.length) throw new UsageError('Name the production: noacg operate ask "<name or id>".');
  if (VERBS.includes(verb) && !words.length) throw new UsageError(`Name the cue: noacg operate ${verb} "<label or id>".`);
  if (verb === 'action' && (words.length < 2 || words.length > 3)) throw new UsageError('Name the graphic and the control: noacg operate action "<graphic>" "<control>" [value].');

  refuseBareFlags(args, ['set']);
  const sets = flagList(args, 'set');
  if (sets.length && !SETTING.includes(verb)) throw new UsageError('--set goes with take, retake or update.');
  const values = sets.length ? readSets(sets) : undefined;

  const origin = noacgUrl();
  const found = await resolveKey(origin);
  if (!found) {
    out.result({ ok: false, url: origin, loggedIn: false });
    out.say(`Not logged in to ${origin} - run \`noacg login\` (or set NOACG_AGENT_KEY).`);
    return EXIT_FINDINGS;
  }
  const { key } = found;
  const say = (ok: boolean, message: string, extra: Record<string, unknown> = {}): number => {
    out.result({ ok, url: origin, ...extra, message });
    out.say(message);
    return ok ? EXIT_OK : EXIT_FINDINGS;
  };
  const post = (body: Record<string, unknown>) => postAsAgent<Record<string, unknown> & { refused?: string; message?: string }>(origin, key, 'operate', body);
  const read = (id: string, press?: number) => getAsAgent<Standing>(origin, key, `operate?production=${encodeURIComponent(id)}&${press === undefined ? 'texts=1&rows=1' : `press=${press}`}&air=1`);
  const show = async (held: Remembered, s: Standing): Promise<number> => {
    if (s.state) await remember(origin, { ...held, air: s.air === true, state: withoutTexts(s.state), taken: undefined });
    return say(s.status === 'allowed', standingText(held.name, s), { production: { id: held.id, name: held.name }, ...s });
  };

  const settle = async (held: Remembered): Promise<void> => {
    const left = (held.pressedAt ?? 0) + SETTLE_MS - Date.now();
    if (left > 0 && left <= SETTLE_MS) await sleep(left);
  };

  try {
    if (verb === 'ask') {
      const onAir = flagBool(args, 'on-air', false);
      const agent = askingAgent();
      const asked = await post({ do: 'ask', production: words.join(' '), ...(onAir ? { air: true } : {}), ...(agent ? { agent } : {}) });
      const production = asked.production as { id: string; name: string };
      if (asked.refused) return say(false, String(asked.message), { refused: asked.refused, production });
      await remember(origin, { ...production, air: onAir });
      let s = await read(production.id);
      const until = Date.now() + (flagBool(args, 'wait', true) ? ALLOW_WAIT_MS : 0);
      if (s.status === 'asked' && Date.now() < until) out.log(`Asked. The user has to press Allow on the open production page of "${production.name}".`);
      // Allowed, and the page has told what it shows.
      while ((s.status === 'asked' || (s.status === 'allowed' && !s.state)) && Date.now() < until) {
        await sleep(1_500);
        s = await read(production.id);
      }
      if (s.status === 'asked') return say(false, `${standingText(production.name, s)} Run the same command again to keep waiting.`, { production, ...s });
      return await show(production, s);
    }

    let held = (await readAll())[origin];
    if (!held) return say(false, 'You have not asked to operate a production. Ask with `noacg operate ask "<name>"`; `noacg productions` lists them.');
    if (verb === 'show') {
      await settle(held);
      return await show(held, await read(held.id));
    }
    if (verb === 'stop') {
      const { stopped } = await post({ do: 'stop', production: held.id });
      return say(true, stopped ? `You no longer operate "${held.name}". What is on stays on.` : `You were not operating "${held.name}".`);
    }

    let target = '';
    let press: Record<string, unknown> | undefined;
    let took: [graphic: string, cue: string] | undefined;
    if (VERBS.includes(verb)) {
      const cue = pickCue([...(held.state?.cues ?? []), ...(held.state?.practice?.folders ?? [])], words.join(' '));
      if (typeof cue === 'string') return say(false, cue);
      if (values && (held.air || !held.state?.practice)) return say(false, PRACTICE_FIRST);
      if (values && !held.state?.practice?.values) return say(false, 'The open page is older than this command and takes no values. Ask the user to reload it, then run `noacg operate`.');
      if (values && !('graphic' in cue && cue.graphic)) return say(false, 'Only a cue of a graphic takes values.');
      const step = verb === 'next' ? held.state?.onAir.find((on) => on.cue === cue.id)?.step : undefined;
      [target, press] = [cue.id, { rev: cue.rev, ...(step ? { step } : {}), ...(values ? { values } : {}) }];
      if ((verb === 'take' || verb === 'retake') && !held.air && 'graphic' in cue && cue.graphic) took = [cue.graphic, cue.id];
    } else if (verb === 'action') {
      const mine = held.air ? undefined : Object.entries(held.taken ?? {}).find(([graphic]) => same(graphic, words[0]));
      if (mine) {
        const [graphic, cue] = mine;
        await settle(held);
        let found: ReturnType<typeof controlsOfTaken>;
        for (let left = CONTROL_READS; ; await sleep(1_000)) {
          try {
            found = controlsOfTaken(held, graphic, cue, await read(held.id));
          } catch (e) {
            found = { why: `${failure(e)} Look with \`noacg operate\` before you try again.` };
          }
          left -= 1;
          if ('controls' in found || !found.wait || !left) break;
        }
        if ('why' in found) return say(false, `Nothing was pressed. ${found.why}`);
        // Only these controls: a cue edited since the agent read it is still refused.
        const taken = Object.fromEntries(Object.entries(held.taken ?? {}).filter(([g]) => g !== graphic));
        held = { ...held, taken, state: { ...held.state!, controls: [...held.state!.controls.filter((c) => c.graphic !== graphic), ...found.controls] } };
        await remember(origin, held);
      }
      const picked = pickControl(held.state?.controls ?? [], words[0], words[1], words[2], flagString(args, 'args'), held.state, !held.air);
      if (typeof picked === 'string') return say(false, picked);
      const { control } = picked;
      [target, press] = [control.graphic, { control: control.id, cue: control.cue, rev: control.rev, args: picked.args }];
    }
    return await send(held, verb, target, press, took);
  } catch (e) {
    return say(false, failure(e));
  }

  async function send(held: Remembered, sent: string, target: string, press: Record<string, unknown> | undefined, took?: [graphic: string, cue: string]): Promise<number> {
    const unknown = 'It is not known whether it ran. Look with `noacg operate` before you press again.';
    let n: number;
    try {
      // A press made for a practice says so: an ordinary page then refuses it, whatever it is.
      const made = held.state?.practice ? { ...press, practice: true } : press;
      const body = { do: 'press', production: held.id, verb: sent, target, ...(made ? { press: made } : {}), ...(held.air ? { air: true } : {}) };
      let taken = await post(body);
      // Not taken, only paced: a run of commands waits its turn rather than failing.
      for (let left = 5; taken.refused === 'slow-down' && left; left -= 1) {
        await sleep(2_000);
        taken = await post(body);
      }
      // The pass is over, or was never given: say which, since after Stop asking again is wrong.
      if (taken.refused === 'no-pass') {
        const now = await read(held.id).catch(() => null);
        if (now?.status === 'ended') return say(false, standingText(held.name, now), { outcome: 'refused', refused: taken.refused, reason: now.reason });
      }
      if (taken.refused === 'no-page' && held.air) return say(false, standingText(held.name, { status: 'allowed', air: true, page: false }), { outcome: 'refused', refused: taken.refused });
      if (taken.refused) return say(false, String(taken.message), { outcome: 'refused', refused: taken.refused });
      n = Number(taken.n);
    } catch (e) {
      // Refused before it was taken, or no answer: only the first is certain.
      if (e instanceof ApiError && e.failure.status < 500) return say(false, failure(e), { outcome: 'refused' });
      return say(false, unknown, { outcome: 'unknown' });
    }
    const until = Date.now() + (held.air ? AIR_PRESS_WAIT_MS : PRESS_WAIT_MS);
    for (let wait = 400; Date.now() < until; wait = 700) {
      await sleep(wait);
      let s: Standing;
      try {
        s = await read(held.id, n);
      } catch {
        continue;
      }
      const p = s.press;
      if (!p?.outcome) continue;
      const taken = took && p.outcome === 'ran' ? { ...held.taken, [took[0]]: took[1] } : held.taken;
      await remember(origin, { ...held, pressedAt: Date.now(), taken });
      const what = p.label ? `${sent} ${p.label}` : sent;
      const words = p.outcome === 'ran' ? `${what}: done.${p.note ? ` ${p.note}` : ''}` : p.outcome === 'unknown' ? `${what}: ${unknown}` : `${what}: ${p.outcome}. ${p.note}${p.outcome === 'refused' && p.note === NOT_FETCHED ? `. ${NOTHING_RAN}` : ''}`;
      return say(p.outcome === 'ran', s.status === 'ended' ? `${words} ${standingText(held.name, s)}` : words, { outcome: p.outcome, note: p.note, status: s.status });
    }
    return say(false, unknown, { outcome: 'unknown' });
  }
}
