// AN AGENT'S PRESS ON THIS PAGE (docs/work-specs/agent-operation/spec.md R6 to R10): what the page
// tells the agent it may press, and how a press is judged and run.
//
// REHEARSAL ONLY, AND GRAPHICS ONLY. This is a way of its own to the graphic verbs, never the page's
// Take, Out or All out dispatch: those also reach NoaCG Bridge, OBS, vMix, CasparCG and the device
// cues. `AgentPage` hands over nothing that does, and `published` is asked again at every press.
//
// A press names its cue and its effect. Take means on, never a toggle, and carries the revision of the
// cue the agent read, so an edit made since is never aired unseen. The operator's selection, PREVIEW
// and folders are never moved.
//
// Pure: runtime imports carry `.ts` so Node resolves them (scripts/agent-operate.test.mjs).

import type { AgentPress, AgentResult, AgentState } from '../backend/agentPass';
import type { ShowCue } from '../model/shows';
import type { GraphicVerbs } from './graphicVerbs';
import type { LiveCueMap } from './liveCue';
import type { PanelCapability, PanelGraphic, PanelOffer } from './panelActions';
import { cueKind, isGraphicCue } from '../model/controlCue.ts';
import { playsOut, readAuto } from '../model/cueEnd.ts';
import type { JsonValue } from '../model/productionData';
import { canonicalJson } from '../model/ografTyped.ts';
import { contentHash } from '../model/contentHash.ts';
import { liveSelection } from './liveControls.ts';
import { ACTIONS_PROTOCOL, ACTION_VERB, judgeAction, readActionPress } from './panelActions.ts';

/** What a press may touch, read from the page as it is when the press runs. */
export interface AgentPage {
  published: boolean;
  cues: readonly ShowCue[];
  liveCue: LiveCueMap;
  graphicOf: (cue: ShowCue) => string | null;
  /** What each graphic was last sent, by field id. */
  aired: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** A graphic's fields, for their titles. */
  fieldsOf: (graphic: string) => readonly { key: string; label: string }[] | null;
  /** Somebody has typed something in this cue that is not saved yet. */
  typing: (cueId: string) => boolean;
  /** The page's own graphic controls, as a hardware panel is offered them. */
  offer: PanelOffer;
  /** Graphics the page's own All out leaves up (the production's OBS scenes). */
  allOutKeeps: ReadonlySet<string>;
  verbs: Pick<GraphicVerbs, 'takeGraphic' | 'outGraphic' | 'update' | 'next'>;
}

const KIND_WORDS = { graphic: 'graphic', server: 'server item', control: 'device cue' } as const;

/** What a cue would air, as one short word: a cue edited since the agent read it has another. */
export function cueRevision(cue: ShowCue): string {
  const holds = [cue.sourceId, cue.values, cue.typed ?? null, cue.adjust ?? null, cue.selection ?? null, cue.auto ?? null];
  return contentHash(canonicalJson(JSON.parse(JSON.stringify(holds)) as JsonValue));
}

const controlRevision = (c: PanelCapability): string => contentHash(JSON.stringify([c.kind, c.args]));

/** One text in the state stays this short: it is there to be recognised. */
const TEXT_CHARS = 120;
/** All texts of one state, well inside the 256 KB the database takes (0182). */
const STATE_CHARS = 50_000;

/** A graphic's texts by field id and title, as `noacg productions` prints them, while there is room. */
function textsWithin(page: AgentPage, left: { chars: number }) {
  return (graphic: string, values: Readonly<Record<string, unknown>> | undefined): Record<string, string> | null => {
    const titles = new Map(page.fieldsOf(graphic)?.map((f) => [f.key, f.label]));
    const texts = Object.fromEntries(
      Object.entries(values ?? {}).flatMap(([id, value]) => {
        if (typeof value !== 'string') return [];
        const flat = value.startsWith('data:') ? '(a file)' : value.slice(0, 4 * TEXT_CHARS).replace(/\s+/g, ' ').trim();
        return [[`${id} ${titles.get(id) ?? ''}`.trim(), flat.length > TEXT_CHARS ? `${flat.slice(0, TEXT_CHARS - 1)}…` : flat]];
      }),
    );
    const size = JSON.stringify(texts).length;
    if (size > left.chars) return null;
    left.chars -= size;
    return texts;
  };
}

export function agentState(page: AgentPage): AgentState {
  const textsOf = textsWithin(page, { chars: STATE_CHARS });
  const onAir = Object.entries(page.liveCue).flatMap(([graphic, cue]) => {
    const texts = cue ? textsOf(graphic, page.aired[graphic]) : null;
    return cue ? [{ graphic, cue, ...(texts ? { texts } : {}) }] : [];
  });
  return {
    v: 1,
    cues: page.cues.map((cue) => {
      if (!isGraphicCue(cue)) return { id: cue.id, label: cue.label, kind: KIND_WORDS[cueKind(cue)] };
      const graphic = page.graphicOf(cue);
      const ends = readAuto(cue);
      // Typed data airs instead of the plain values, and a cue tied to live data takes its texts from there.
      const texts = graphic && !cue.typed && !cue.selection ? textsOf(graphic, cue.values) : null;
      return {
        id: cue.id,
        label: cue.label,
        ...(graphic ? { graphic } : {}),
        ...(graphic && page.liveCue[graphic] === cue.id ? { on: true as const } : {}),
        rev: cueRevision(cue),
        ...(ends && playsOut(ends.then) ? { timed: true as const } : {}),
        ...(texts ? { texts } : { more: true as const }),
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
            rev: controlRevision(c),
            ...(c.options ? { options: c.options.map((o) => o.value) } : c.kind === 'step' ? { args: 'step' as const } : c.args ? { args: 'json' as const } : {}),
            ...(c.allowed ? {} : { blocked: c.note ?? 'not allowed right now' }),
          }))
        : [],
    ),
  };
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** JUDGE A PRESS AND RUN IT. Never throws: an answer that is not known says so. */
export async function runAgentPress(press: AgentPress, page: AgentPage): Promise<AgentResult> {
  let label = '';
  const said = (outcome: AgentResult['outcome'], note = ''): AgentResult => ({ n: press.n, outcome, note, label });
  try {
    if (page.published) return said('refused', 'The production is published.');
    if (press.verb === 'all-out') {
      const up = Object.keys(page.liveCue).filter((g) => page.liveCue[g] && !page.allOutKeeps.has(g));
      if (up.length === 0) return said('ran', 'No graphic was up.');
      const failed = (await Promise.all(up.map((g) => page.verbs.outGraphic(g)))).find((r) => !r.ok);
      return failed ? said('failed', failed.note) : said('ran');
    }
    if (press.verb === 'action') {
      const now = { relay: true, graphics: page.offer.list().graphics };
      const cap = now.graphics.find((g) => g.graphic === press.target)?.caps.find((c) => c.id === press.control);
      label = cap ? `${press.target}: ${cap.label}` : press.target;
      if (cap && press.rev !== controlRevision(cap)) return said('refused', `${cap.label} changed since you read it. Read it again.`);
      const read = readActionPress({ v: ACTIONS_PROTOCOL, verb: ACTION_VERB, press_id: String(press.n), claim: 0, seen: 0, target: press.target, instance: text(press.cue), cap: press.control, args: press.args ?? {} });
      if (!read || 'invalid' in read) return said('refused', 'That control press is not one this page can read.');
      const judged = judgeAction(read, now, now);
      if ('refused' in judged) return said('refused', judged.note);
      const done = await page.offer.act(judged.run);
      return said(done.outcome === 'accepted' ? 'ran' : done.outcome, done.note);
    }

    const cue = page.cues.find((c) => c.id === press.target);
    if (!cue) return said('refused', 'That cue is no longer in the rundown.');
    label = cue.label;
    if (!isGraphicCue(cue)) return said('refused', `An agent operates graphics only, and this is a ${KIND_WORDS[cueKind(cue)]}.`);
    const graphic = page.graphicOf(cue);
    if (!graphic) return said('refused', 'Its graphic is no longer in the production.');
    const on = page.liveCue[graphic] === cue.id;
    if (press.verb === 'take' && on) return said('refused', 'It is already on. Use retake to play it again.');
    if (press.verb !== 'take' && !on) return said('refused', 'It is not on.');
    if (press.verb === 'take' || press.verb === 'retake' || press.verb === 'update') {
      if (page.typing(cue.id)) return said('refused', 'Somebody is typing in this cue.');
      if (press.rev !== cueRevision(cue)) return said('refused', 'The cue was edited since you read it. Read it again.');
    }
    const sel = liveSelection(graphic, page.cues, page.liveCue);
    switch (press.verb) {
      case 'take':
      case 'retake': {
        // Direct: a cue set to go off by itself still does, and never starts the cue after it (R14).
        const taken = await page.verbs.takeGraphic(cue, press.verb === 'take' ? 'Take' : 'Re-take', true);
        if (!taken) return said('refused', 'Its graphic is no longer in the production.');
        return taken.ok ? said('ran', taken.unconfirmed ? taken.note : '') : said(taken.uncertain ? 'unknown' : taken.replaced ? 'refused' : 'failed', taken.note);
      }
      case 'out': {
        const out = await page.verbs.outGraphic(graphic);
        return out.ok ? said('ran') : said(out.uncertain ? 'unknown' : 'failed', out.note);
      }
      case 'update':
      case 'next': {
        const done = await page.verbs[press.verb](sel);
        return said(done.outcome === 'accepted' ? 'ran' : done.outcome, done.note);
      }
      default:
        return said('refused', 'This page does not know that press.');
    }
  } catch {
    return said('unknown', 'The page could not say what came of it.');
  }
}
