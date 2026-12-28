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
import type { ShowCue } from '../model/shows';
import type { GraphicPage, GraphicVerbs } from './graphicVerbs';
import type { LiveCueMap } from './liveCue';
import type { PanelCapability, PanelGraphic, PanelOffer } from './panelActions';
import { cueKind, isGraphicCue } from '../model/controlCue.ts';
import { playsOut, readAuto } from '../model/cueEnd.ts';
import { overlayBoundValues, type JsonValue } from '../model/productionData.ts';
import { ALL_OUT_ROWS_PER_WINDOW, BURST_WINDOW_MS, allOutWaves } from './allOut.ts';
import { clearAllCueBatches } from './cueItems.ts';
import { withEnds, type FolderEnds } from './folderEnds.ts';
import { canonicalJson } from '../model/ografTyped.ts';
import { contentHash } from '../model/contentHash.ts';
import { changedNote, liveSelection } from './liveControls.ts';
import { folderRevision, practiceRevision, practiceState, practiseAllOut, practiseCue, practiseFolder, type PracticeDoor } from './agentPractice.ts';
import { practiceWords } from './practiceWords.ts';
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
  /** A graphic's fields, for their titles. */
  fieldsOf: (graphic: string) => readonly { key: string; label: string }[] | null;
  /** Somebody has typed something in this cue that is not saved yet. */
  typing: (cueId: string) => boolean;
  /** The page's own graphic controls, as a hardware panel is offered them. */
  offer: PanelOffer;
  /** Graphics the page's own All out leaves up (the production's OBS scenes). */
  allOutKeeps: ReadonlySet<string>;
  /** Changes when somebody else moves the graphic (graphicVerbs.ts `movedBy`). */
  movedBy: (graphic: string) => string;
  verbs: Pick<GraphicVerbs, 'takeGraphic' | 'outGraphic' | 'update' | 'next' | 'under' | 'send'>;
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
    endFolders?: (up: readonly string[]) => { graphics: string[]; ends: FolderEnds } | null;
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

/** JUDGE A PRESS AND RUN IT. Never throws: an answer that is not known says so. `air`: what the pass is
 *  for; `limit`: gives the press up, for one on air. */
export async function runAgentPress(press: AgentPress, read: () => AgentPage, { air, limit }: { air: boolean; limit: AbortSignal }): Promise<AgentResult> {
  const off = press.verb === 'all-out' || press.verb === 'out';
  const refuse = (note: string): AgentResult => ({ n: press.n, outcome: 'refused', note, label: '' });
  if (read().published !== air) return refuse(air ? 'The production is no longer published.' : 'The production is published.');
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
  const done = await judged(press, page, (run) => page.verbs.under(limit, run));
  return limit.aborted && done.outcome === 'failed' ? { ...done, outcome: 'unknown', note: 'It was given up before NoaCG heard that it arrived.' } : done;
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
      const up = page.air?.allOut() ?? Object.keys(page.liveCue).filter((g) => page.liveCue[g] && !page.allOutKeeps.has(g));
      // Before the graphics that are up, so its number is the lower one: an All out stands over every
      // earlier press of this page still on its way.
      const ending = page.air?.endFolders?.(up) ?? null;
      const others = ending?.graphics.length ? send(() => page.verbs.send(withEnds(clearAllCueBatches(ending.graphics), { ...ending.ends, idle: true }), 'All out', true)) : null;
      if (up.length === 0) {
        const sent = await others;
        if (sent && !sent.ok) return said(sent.uncertain ? 'unknown' : 'failed', sent.note);
        return page.air && !page.air.known() ? said('unknown', 'The page has not read what is on air.') : said('ran', 'No graphic was up.');
      }
      // In the page's own waves: a stop and its marker each, so the user's next presses keep their room.
      const waves = allOutWaves(up.map(() => 2), Math.max(10, ALL_OUT_ROWS_PER_WINDOW - 2 * (ending?.graphics.length ?? 0)));
      const done = [];
      for (let wave = 0; wave <= waves[waves.length - 1]; wave += 1) {
        if (wave > 0) await new Promise((resolve) => setTimeout(resolve, BURST_WINDOW_MS));
        done.push(...(await Promise.all(up.filter((_, i) => waves[i] === wave).map((g) => send(() => ending ? page.verbs.outGraphic(g, undefined, ending.ends) : page.verbs.outGraphic(g))))));
      }
      const last = await others;
      const failed = done.find((r) => !r.ok) ?? (last && !last.ok ? last : undefined);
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
      return said(done.outcome === 'accepted' ? 'ran' : done.outcome, done.note);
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
    if (page.practice && !isGraphicCue(cue)) {
      if (press.verb !== 'out' && page.typing(cue.id)) return said('refused', 'Somebody is typing in this cue.');
      const done = await practiseCue(page.practice, press, cue, revisionIn(page)(cue));
      return said(done.outcome, worded(done.note));
    }
    if (!isGraphicCue(cue)) return said('refused', `An agent operates graphics only, and this is a ${KIND_WORDS[cueKind(cue)]}.`);
    const graphic = page.graphicOf(cue);
    if (!graphic) return said('refused', 'Its graphic is no longer in the production.');
    const on = page.liveCue[graphic] === cue.id;
    if (press.verb === 'take' && on) return said('refused', 'It is already on. Use retake to play it again.');
    // An Out goes to its graphic also while the page does not know what is up.
    if (press.verb !== 'take' && !on && !(press.verb === 'out' && page.air && !page.air.known())) return said('refused', 'It is not on.');
    // Two Nexts where one was meant would show what comes after too early (R23).
    if (press.verb === 'next' && page.air && press.step !== page.movedBy(graphic)) return said('refused', press.step === undefined ? `You have not read ${graphic} since it went on. Run \`noacg operate\`, then next.` : `Somebody else moved ${graphic}, or the page was reloaded, since you read it. Read it again.`);
    if (press.verb === 'take' || press.verb === 'retake' || press.verb === 'update') {
      if (page.typing(cue.id)) return said('refused', 'Somebody is typing in this cue.');
      if (press.rev !== cueRevision(cue)) return said('refused', 'The cue was edited since you read it. Read it again.');
    }
    const sel = liveSelection(graphic, page.cues, page.liveCue);
    switch (press.verb) {
      case 'take':
      case 'retake': {
        // Direct: a cue set to go off by itself still does, and never starts the cue after it (R14).
        const taken = await send(() => page.verbs.takeGraphic(cue, press.verb === 'take' ? 'Take' : 'Re-take', true));
        if (!taken) return said('refused', 'Its graphic is no longer in the production.');
        return taken.ok ? said('ran', taken.unconfirmed ? taken.note : '') : said(taken.uncertain ? 'unknown' : taken.replaced ? 'refused' : 'failed', taken.note);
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
