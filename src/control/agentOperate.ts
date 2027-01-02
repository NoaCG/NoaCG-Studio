// AN AGENT'S PRESS ON THIS PAGE (docs/work-specs/agent-operation/spec.md R6 to R10): what the page
// tells the agent it may press, and how a press is judged and run.
//
// GRAPHICS ONLY, except on a page that practises, whose seal lets nothing out: there `practice` carries
// the page's own ways to every cue (./agentPractice.ts). Everywhere else this is a way of its own to the
// graphic verbs, never the page's Take, Out or All out dispatch: those also reach NoaCG Bridge, OBS, vMix, CasparCG and the device
// cues. `AgentPage` hands over nothing that does.
//
// A pass is for a rehearsal or for air, and a press runs only while the page is what its pass is for. On
// air (R19 to R23) the page must know what is up, the press waits for a person's that is still being sent,
// and it is given up when `limit` says so.
//
// A press names its cue and its effect. Take means on, never a toggle, and carries the revision of the
// cue the agent read, so an edit made since is never aired unseen. The operator's selection, PREVIEW
// and folders are never moved.
//
// Pure: runtime imports carry `.ts` so Node resolves them (scripts/agent-operate.test.mjs).

import type { AgentPress, AgentResult, AgentState } from '../backend/agentPass';
import type { FieldDescriptor } from '../model/fieldModel';
import type { ShowCue } from '../model/shows';
import type { GraphicPage, GraphicVerbs } from './graphicVerbs';
import type { LiveCueMap } from './liveCue';
import type { PanelCapability, PanelGraphic, PanelOffer } from './panelActions';
import { cueKind, isGraphicCue } from '../model/controlCue.ts';
import { playsOut, readAuto } from '../model/cueEnd.ts';
import { looksLikeColor } from '../model/cssVars.ts';
import { overlayBoundValues, type JsonValue } from '../model/productionData.ts';
import { BURST_WINDOW_MS, allOutWaves } from './allOut.ts';
import { valueFor } from './contentFormats.ts';
import type { Ending } from './folderEnds.ts';
import { canonicalJson } from '../model/ografTyped.ts';
import { contentHash } from '../model/contentHash.ts';
import { changedNote, liveSelection } from './liveControls.ts';
import { folderRevision, practiceRevision, practiceState, practiseAllOut, practiseCue, practiseFolder, type PracticeDoor } from './agentPractice.ts';
import { practiceWords } from './practiceWords.ts';
import { asksFirst } from '../model/askFirst.ts';
import { AGENT_ASKS, AGENT_MIX } from './askFirst.ts';
import { sampleAired } from './sampleName.ts';
import { ACTIONS_PROTOCOL, ACTION_VERB, judgeAction, readActionPress } from './panelActions.ts';

/** What a press may touch, read from the page as it is when the press runs. */
export interface AgentPage {
  published: boolean;
  cues: readonly ShowCue[];
  liveCue: LiveCueMap;
  graphicOf: (cue: ShowCue) => string | null;
  /** What each graphic was last sent, by field id. */
  aired: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Typed data is what this graphic was last sent. */
  typedAired: (graphic: string) => boolean;
  /** What a graphic's connected fields hold now, by field id: a Take airs these over the cue's own. */
  boundNow: GraphicPage['boundNow'];
  /** The cue's connected fields with nothing to show yet: a Take is refused rather than air their saved text. */
  unread: (cue: ShowCue, graphic: string) => readonly string[];
  /** A graphic's fields, for their titles and what each can hold. */
  fieldsOf: (graphic: string) => readonly FieldDescriptor[] | null;
  /** Our own sample name that a Take of the cue would put in front of viewers (./sampleName.ts), or null. */
  sampleOf?: (cue: ShowCue) => string | null;
  /** Whether a press that sends this cue's texts would leave two rows of one table on air, with nobody's yes. */
  mixes?: (cue: ShowCue) => boolean;
  /** Somebody has typed something in this cue that is not saved yet. */
  typing: (cueId: string) => boolean;
  /** The page's own graphic controls, as a hardware panel is offered them. */
  offer: PanelOffer;
  /** Graphics the page's own All out leaves up (the production's OBS scenes). */
  allOutKeeps: ReadonlySet<string>;
  /** End the user's own hold and the questions that wait for a yes: no Take goes on after an All out. */
  endAsks: () => void;
  /** Changes when somebody else moves the graphic (graphicVerbs.ts `movedBy`). */
  movedBy: (graphic: string) => string;
  verbs: Pick<GraphicVerbs, 'takeGraphic' | 'outGraphic' | 'update' | 'next' | 'under' | 'outAll' | 'allOutPressed'>;
  /** Only a published production's page has these, each read when it is asked. */
  air?: {
    /** The page has read what is on air and hears every change. */
    known: () => boolean;
    /** Something that could show a graphic reports now. */
    output: () => boolean;
    /** A person's press, or a folder's, is still being sent. */
    sending: () => boolean;
    /** Changes when the user presses All out or stops sending (hostedControl.ts `sendStopGeneration`). */
    stops: () => number;
    /** What the page's own All out would clear, the scenes' graphics left out. */
    allOut: () => readonly string[];
    /** End the folders still sending, here and on the other pages: what else goes off for it
     *  (folderPlayout.ts `endAll`), or null. */
    endFolders?: (up: readonly string[]) => Ending | null;
  };
  /** Only a page that practises has these. */
  practice?: PracticeDoor;
}

const KIND_WORDS = { graphic: 'graphic', server: 'server item', control: 'device cue' } as const;

/** What a cue would air, as one short word: a cue edited since the agent read it has another. */
export function cueRevision(cue: ShowCue): string {
  const holds = [cue.sourceId, cue.values, cue.typed ?? null, cue.adjust ?? null, cue.selection ?? null, cue.auto ?? null];
  return contentHash(canonicalJson(JSON.parse(JSON.stringify(holds)) as JsonValue));
}

/** A cue's revision as this page's agent reads it: a clip's or a device cue's only where it can be pressed. */
const revisionIn = (page: AgentPage) => (cue: ShowCue): string =>
  isGraphicCue(cue) || !page.practice ? cueRevision(cue) : practiceRevision(cue, page.practice.itemOf(cue));

/** A control's: what it takes, and on air that nobody else has moved its graphic since (R23). */
const controlRevision = (page: AgentPage, graphic: string, c: PanelCapability): string => contentHash(JSON.stringify([c.kind, c.args, ...(page.air ? [page.movedBy(graphic)] : [])]));

/** One text in the state stays this short: it is there to be recognised. */
const TEXT_CHARS = 120;
/** All texts of one state, in bytes. The database takes 256 KB with the cues and controls (0182). */
const STATE_BYTES = 60_000;

/** One line, cut between characters: half of an emoji is text the database refuses. */
function shortText(value: string): string {
  if (value.startsWith('data:')) return '(a file)';
  const chars = [...value.slice(0, 4 * TEXT_CHARS).replace(/[\ud800-\udfff]/gu, '').replace(/\s+/g, ' ').trim()];
  return chars.length > TEXT_CHARS ? `${chars.slice(0, TEXT_CHARS - 1).join('')}…` : chars.join('');
}

type Told = { texts: Record<string, string> } | { untold: 'room' | 'typed' | 'live' };

/** A graphic's texts by field id and title, as `noacg productions` prints them, while there is room. */
function textsWithin(page: AgentPage, bytes: number): (graphic: string, values: Readonly<Record<string, unknown>> | undefined) => Told {
  const titles = new Map<string, Map<string, string>>();
  const encoder = new TextEncoder();
  let left = bytes;
  return (graphic, values) => {
    if (left <= 0) return { untold: 'room' };
    if (!titles.has(graphic)) titles.set(graphic, new Map(page.fieldsOf(graphic)?.map((f) => [f.key, f.label])));
    const texts = Object.fromEntries(
      Object.entries(values ?? {}).flatMap(([id, value]) => (typeof value === 'string' ? [[`${id} ${titles.get(graphic)!.get(id) ?? ''}`.trim(), shortText(value)]] : [])),
    );
    left -= encoder.encode(JSON.stringify(texts)).length;
    return left < 0 ? { untold: 'room' } : { texts };
  };
}

export function agentState(page: AgentPage): AgentState {
  const textsOf = textsWithin(page, STATE_BYTES);
  const bound = new Map<string, Record<string, string>>();
  const boundNow = (graphic: string) => bound.get(graphic) ?? bound.set(graphic, page.boundNow(graphic)).get(graphic)!;
  const wouldAir = (cue: ShowCue, graphic: string) => ({
    ...overlayBoundValues(cue.values, boundNow(graphic)),
    ...Object.fromEntries(page.unread(cue, graphic).map((field) => [field, '(nothing from its source yet)'])),
  });
  const onAir = Object.entries(page.liveCue).flatMap(([graphic, cue]) => {
    if (!cue) return [];
    // Typed data airs beside the plain texts, which can then be of a cue before this one.
    return [{ graphic, cue, ...(page.air ? { step: page.movedBy(graphic) } : {}), ...(page.typedAired(graphic) ? { untold: 'typed' as const } : textsOf(graphic, page.aired[graphic])) }];
  });
  return {
    v: 1,
    cues: page.cues.map((cue) => {
      if (!isGraphicCue(cue)) {
        const kind = { id: cue.id, label: cue.label, kind: KIND_WORDS[cueKind(cue)] };
        return page.practice ? { ...kind, rev: revisionIn(page)(cue), ...(page.practice.up(cue) ? { on: true as const } : {}) } : kind;
      }
      const graphic = page.graphicOf(cue);
      const ends = readAuto(cue);
      return {
        id: cue.id,
        label: cue.label,
        ...(graphic ? { graphic } : {}),
        ...(graphic && page.liveCue[graphic] === cue.id ? { on: true as const } : {}),
        rev: cueRevision(cue),
        ...(ends && playsOut(ends.then) ? { timed: true as const } : {}),
        // Typed data airs instead of the plain values, and a cue tied to live data takes its texts from there.
        ...(!graphic ? {} : cue.typed ? { untold: 'typed' as const } : cue.selection ? { untold: 'live' as const } : textsOf(graphic, wouldAir(cue, graphic))),
      };
    }),
    onAir,
    // Only of graphics that are up: a control presses what is on, and off air every one is refused.
    controls: page.offer.list().graphics.flatMap((g: PanelGraphic) =>
      g.live
        ? g.caps.filter((c) => c.invocable).map((c) => ({
            graphic: g.graphic,
            id: c.id,
            label: c.label,
            cue: g.live!,
            rev: controlRevision(page, g.graphic, c),
            ...(c.options ? { options: c.options.map((o) => o.value) } : c.kind === 'step' ? { args: 'step' as const } : c.args ? { args: 'json' as const } : {}),
            ...(c.allowed ? {} : { blocked: c.note ?? 'not allowed right now' }),
          }))
        : [],
    ),
    ...(page.air ? { air: { known: page.air.known(), output: page.air.output() } } : {}),
    ...(page.practice ? { practice: practiceState(page.practice, page.cues, revisionIn(page), shortText) } : {}),
  };
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** How long a press on air waits for a person's that is still being sent. */
const SENDING_WAIT_MS = 2_000;

const givenUp = (limit: AbortSignal) => new Promise<AgentResult & { outcome: 'failed' }>((resolve) => {
  limit.addEventListener('abort', () => resolve({ n: 0, outcome: 'failed', note: '', label: '' }), { once: true });
});

/** JUDGE A PRESS AND RUN IT. Never throws: an answer that is not known says so. `air`: what the pass is
 *  for; `limit`: gives the press up, for one on air. */
export async function runAgentPress(press: AgentPress, read: () => AgentPage, { air, limit }: { air: boolean; limit: AbortSignal }): Promise<AgentResult> {
  const off = press.verb === 'all-out' || press.verb === 'out';
  const refuse = (note: string): AgentResult => ({ n: press.n, outcome: 'refused', note, label: '' });
  if (read().published !== air) return refuse(air ? 'The production is no longer published.' : 'The production is published.');
  if (press.values !== undefined) return air ? refuse(ONLY_IN_PRACTICE) : givenThenRun(press, read, limit);
  if (!air) return judged(press, read(), (run) => run());
  const unread = () => !off && !read().air?.known();
  const UNREAD = 'The page has lost its live link or is still reading what is on air. Wait, read it again, and tell the user if it lasts.';
  if (unread()) return refuse(UNREAD);
  // On a slow link it would end the person's press and then be given up itself (R23).
  if (press.verb !== 'all-out') {
    const stops = read().air?.stops();
    // By the clock: a covered window's timers come late.
    for (const from = Date.now(); read().air?.sending(); ) {
      if (Date.now() - from >= SENDING_WAIT_MS || limit.aborted) return refuse('A press of the user is still being sent. Read it again in a moment.');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    // Asked for before they cleared the screen, so it never goes up after (#2655 R7a).
    if (read().air?.stops() !== stops) return refuse('The user pressed All out or stopped sending meanwhile. Read it again.');
  }
  // The link can go while it waited.
  if (unread()) return refuse(UNREAD);
  if (limit.aborted) return refuse('It was stopped before it was sent.');
  const page = read();
  if (page.published !== air) return refuse('The production is no longer published.');
  // An All out may still be on its way when the agent gives it up: answered then, as not known.
  const done = await Promise.race([judged(press, page, (run) => page.verbs.under(limit, run)), ...(press.verb === 'all-out' ? [givenUp(limit)] : [])]);
  return limit.aborted && done.outcome === 'failed' ? { ...done, n: press.n, outcome: 'unknown', note: 'It was given up before NoaCG heard that it arrived.' } : done;
}

/** Why a graphic cue's press may not run on the page as it is, or null. */
function cueRefusal(press: AgentPress, page: AgentPage, cue: ShowCue, graphic: string): string | null {
  const on = page.liveCue[graphic] === cue.id;
  if (press.verb === 'take' && on) return 'It is already on. Use retake to play it again.';
  // An Out goes to its graphic also while the page does not know what is up.
  if (press.verb !== 'take' && !on && !(press.verb === 'out' && page.air && !page.air.known())) return 'It is not on.';
  // Two Nexts where one was meant would show what comes after too early (R23).
  if (press.verb === 'next' && page.air && press.step !== page.movedBy(graphic)) return press.step === undefined ? `You have not read ${graphic} since it went on. Run \`noacg operate\`, then next.` : `Somebody else moved ${graphic}, or the page was reloaded, since you read it. Read it again.`;
  if (press.verb === 'take' || press.verb === 'retake' || press.verb === 'update') {
    if (page.typing(cue.id)) return 'Somebody is typing in this cue.';
    if (press.rev !== cueRevision(cue)) return 'The cue was edited since you read it. Read it again.';
  }
  return null;
}

const ONLY_IN_PRACTICE = 'Values can be given only in a practice, where nothing is saved. Ask the user to press Setup, Practice, then ask again.';

/** How long the page may take to draw a cue with the values it was given. */
const DRAWN_WAIT_MS = 1_000;

/** The values as the graphic's fields hold them, or why not. Never quotes one: the note is recorded (R13). */
function readValues(given: unknown, page: AgentPage, cue: ShowCue, graphic: string): Record<string, string> | string {
  const pairs = given && typeof given === 'object' && !Array.isArray(given) ? Object.entries(given) : [];
  if (!pairs.length) return 'The values are not ones this page can read.';
  if (cue.typed !== undefined) return 'This cue has typed data, which takes no values from an agent.';
  const fields = page.fieldsOf(graphic) ?? [];
  const fixed = page.practice!.fixed(cue);
  const values: Record<string, string> = {};
  for (const [key, raw] of pairs) {
    const field = fields.find((f) => f.key === key);
    if (!field) return `The graphic has no such field. It has: ${fields.map((f) => f.key).join(', ')}.`;
    if (fixed.includes(key)) return `${key} comes from the production's data or a vote, not from the cue.`;
    if (field.kind === 'image') return `${key} is a picture, which the user chooses.`;
    const value = typeof raw === 'string' && (field.kind !== 'color' || looksLikeColor(raw)) ? valueFor(field, raw) : null;
    if (value === null) return `${key} cannot hold that: it is a ${field.kind === 'number' ? 'number' : field.kind === 'color' ? 'colour, such as #0b6e6e' : field.kind === 'toggle' ? 'switch, 1 or 0' : field.options ? `choice of ${field.options.map((o) => o.value).join(', ')}` : 'text'}.`;
    values[key] = value;
  }
  return values;
}

/** A PRESS THAT BRINGS VALUES (docs/work-specs/practice-run/spec.md Q19), as a person would type them first: only on a page
 *  that practises. All is judged before anything is written; they are laid over the cue in memory, and
 *  the press is judged once more on the page that shows them. */
async function givenThenRun(press: AgentPress, read: () => AgentPage, limit: AbortSignal): Promise<AgentResult> {
  const { values: given, ...plain } = press;
  const page = read();
  const cue = page.cues.find((c) => c.id === press.target);
  const label = cue?.label ?? '';
  const refuse = (note: string): AgentResult => ({ n: press.n, outcome: 'refused', note, label });
  try {
    if (!page.practice || press.practice === undefined) return refuse(ONLY_IN_PRACTICE);
    if (press.verb !== 'take' && press.verb !== 'retake' && press.verb !== 'update') return refuse('Only take, retake and update bring values.');
    const graphic = cue && isGraphicCue(cue) ? page.graphicOf(cue) : null;
    if (!cue || !graphic) return refuse('Only a cue of a graphic takes values.');
    const why = cueRefusal(plain, page, cue, graphic);
    if (why) return refuse(why);
    const values = readValues(given, page, cue, graphic);
    if (typeof values === 'string') return refuse(values);
    page.practice.give(cue.id, values);
    const drawn = () => {
      const now = read().cues.find((c) => c.id === cue.id);
      return !now || Object.entries(values).every(([key, value]) => now.values[key] === value);
    };
    const KEPT = 'The values stay in the cue until the practice ends.';
    // Looked at before the clock: a covered window's timers come late.
    for (const from = Date.now(); !drawn(); ) {
      if (Date.now() - from >= DRAWN_WAIT_MS) return refuse(`The page did not show the values in time, so it was not pressed. ${KEPT}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (limit.aborted) return refuse(`It was stopped before it was pressed. ${KEPT}`);
    const now = read();
    if (now.published || !now.practice) return refuse('The practice has ended.');
    // The revision of the cue that was judged, with the values: an edit saved meanwhile is another.
    const done = await judged({ ...plain, rev: cueRevision({ ...cue, values: { ...cue.values, ...values } }) }, now, (run) => run());
    return done.outcome === 'ran' ? done : { ...done, note: `${done.note} ${KEPT}`.trim() };
  } catch {
    return { n: press.n, outcome: 'unknown', note: 'The page could not say what came of it.', label };
  }
}

/** What a button sent, by field, and which were empty: an agent cannot see that nothing showed. Never
 *  quotes a value, since the note is recorded (R13), and stays inside its 300 characters. */
function sentNote(sent: Readonly<Record<string, string>> | undefined, fields: readonly FieldDescriptor[] | null): string {
  const named = Object.entries(sent ?? {})
    .map(([key, value]) => ({ name: `${key} ${[...shortText(fields?.find((f) => f.key === key)?.label ?? '')].slice(0, 40).join('')}`.trim(), empty: !value.trim() }))
    // The empty ones first: they are what the agent has to know.
    .sort((a, b) => Number(b.empty) - Number(a.empty));
  if (!named.length) return '';
  const more = named.length - 4;
  return `It sent ${named.slice(0, 4).map((f) => (f.empty ? `${f.name} (empty)` : f.name)).join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
}

async function judged(press: AgentPress, page: AgentPage, send: <T>(run: () => Promise<T>) => Promise<T>): Promise<AgentResult> {
  let label = '';
  const said = (outcome: AgentResult['outcome'], note = ''): AgentResult => ({ n: press.n, outcome, note, label });
  // Nothing was sent and nothing is on air here, and the note says so.
  const worded = (note: string) => practiceWords(note, [...page.cues.map((c) => c.label), ...(page.practice?.folders ?? []).map((f) => f.name)]);
  try {
    // A practice's pass and its presses end with it (docs/work-specs/practice-run/spec.md Q17).
    if (press.practice !== undefined && !page.practice) return said('refused', 'That press was made for a practice, and this page is not one. Read it again.');
    if (press.verb === 'all-out' && page.practice) {
      const done = await practiseAllOut(page.practice, page.cues);
      return said(done.outcome, worded(done.note));
    }
    if (press.verb === 'all-out') {
      page.endAsks();
      const made = page.verbs.allOutPressed();
      const up = page.air?.allOut() ?? Object.keys(page.liveCue).filter((g) => page.liveCue[g] && !page.allOutKeeps.has(g));
      const ending = page.air?.endFolders?.(up) ?? null;
      const ended = ending && (up.length || ending.graphics.length) ? await send(() => page.verbs.outAll(up, ending)) : null;
      if (ended && !ended.ok) return said(ended.uncertain ? 'unknown' : 'failed', ended.note);
      if (ended && (up.length || ended.note)) return said('ran', ended.note || undefined);
      if (up.length === 0) {
        return page.air && !page.air.known() ? said('unknown', 'The page has not read what is on air.') : said('ran', 'No graphic was up.');
      }
      // In the page's own waves: a stop and its marker each, so the user's next presses keep their room.
      const waves = allOutWaves(up.map(() => 2));
      const done = [];
      for (let wave = 0; wave <= waves[waves.length - 1]; wave += 1) {
        if (wave > 0) await new Promise((resolve) => setTimeout(resolve, BURST_WINDOW_MS));
        done.push(...(await Promise.all(up.filter((_, i) => waves[i] === wave).map((g) => send(() => page.verbs.outGraphic(g, undefined, made))))));
      }
      const failed = done.find((r) => !r.ok && !r.replaced);
      return failed ? said(failed.uncertain ? 'unknown' : 'failed', failed.note) : said('ran');
    }
    if (press.verb === 'action') {
      const now = { relay: true, graphics: page.offer.list().graphics };
      const cap = now.graphics.find((g) => g.graphic === press.target)?.caps.find((c) => c.id === press.control);
      label = cap ? `${press.target}: ${cap.label}` : press.target;
      if (cap && press.rev !== controlRevision(page, press.target, cap)) return said('refused', `${cap.label} changed, or somebody else moved ${press.target} or reloaded the page, since you read it. Read it again.`);
      const read = readActionPress({ v: ACTIONS_PROTOCOL, verb: ACTION_VERB, press_id: String(press.n), claim: 0, seen: 0, target: press.target, instance: text(press.cue), cap: press.control, args: press.args ?? {} });
      if (!read || 'invalid' in read) return said('refused', 'That control press is not one this page can read.');
      const action = judgeAction(read, now, now);
      if ('refused' in action) return said('refused', action.note === changedNote(press.target) ? `${action.note} Read it again.` : action.note);
      const done = await send(() => page.offer.act(action.run));
      return done.outcome === 'accepted' ? said('ran', sentNote(done.sent, page.fieldsOf(press.target))) : said(done.outcome, done.note);
    }

    const folder = page.practice?.folders.find((f) => f.id === press.target);
    if (page.practice && folder) {
      label = folder.name;
      const members = page.practice.membersOf(folder);
      if (press.verb !== 'out' && members.some((c) => page.typing(c.id))) return said('refused', 'Somebody is typing in one of its cues.');
      const done = await practiseFolder(page.practice, press, folder, folderRevision(folder, members.map((c) => ({ id: c.id, rev: revisionIn(page)(c), delayMs: c.delayMs }))));
      return said(done.outcome, worded(done.note));
    }
    const cue = page.cues.find((c) => c.id === press.target);
    if (!cue) return said('refused', 'That cue is no longer in the rundown.');
    label = cue.label;
    if ((press.verb === 'take' || press.verb === 'retake') && asksFirst(cue)) return said('refused', AGENT_ASKS);
    if (page.practice && !isGraphicCue(cue)) {
      if (press.verb !== 'out' && page.typing(cue.id)) return said('refused', 'Somebody is typing in this cue.');
      const done = await practiseCue(page.practice, press, cue, revisionIn(page)(cue));
      return said(done.outcome, worded(done.note));
    }
    if (!isGraphicCue(cue)) return said('refused', `An agent operates graphics only, and this is a ${KIND_WORDS[cueKind(cue)]}.`);
    const graphic = page.graphicOf(cue);
    if (!graphic) return said('refused', 'Its graphic is no longer in the production.');
    const why = cueRefusal(press, page, cue, graphic);
    if (why) return said('refused', why);
    if ((press.verb === 'take' || press.verb === 'retake' || press.verb === 'update') && page.mixes?.(cue)) return said('refused', AGENT_MIX);
    const sel = liveSelection(graphic, page.cues, page.liveCue);
    switch (press.verb) {
      case 'take':
      case 'retake': {
        // Direct: a cue set to go off by itself still does, and never starts the cue after it (R14).
        const sample = page.sampleOf?.(cue) ?? null;
        const taken = await send(() => page.verbs.takeGraphic(cue, press.verb === 'take' ? 'Take' : 'Re-take', true));
        if (!taken) return said('refused', 'Its graphic is no longer in the production.');
        return taken.ok ? said('ran', taken.unconfirmed ? taken.note : sample ? sampleAired(sample) : '') : said(taken.uncertain ? 'unknown' : taken.replaced || taken.asks ? 'refused' : 'failed', taken.note);
      }
      case 'out': {
        const out = await send(() => page.verbs.outGraphic(graphic));
        return out.ok ? said('ran') : said(out.uncertain ? 'unknown' : 'failed', out.note);
      }
      case 'update':
      case 'next': {
        const verb = press.verb;
        const done = await send(() => page.verbs[verb](sel));
        return said(done.outcome === 'accepted' ? 'ran' : done.outcome, done.note);
      }
      default:
        return said('refused', 'This page does not know that press.');
    }
  } catch {
    return said('unknown', 'The page could not say what came of it.');
  }
}
