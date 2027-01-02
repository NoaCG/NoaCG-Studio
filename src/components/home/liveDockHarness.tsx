// THE LIVE DOCK ON A BLANK PAGE, for its layout spec (e2e/live-dock-layout.spec.ts,
// obs-scene-operations AC-4). Nothing in the app imports this. It mounts the real LiveDock with the
// real control modules over a record the spec gives, and lets the spec move each scene's reported
// OBS position, which only a backend's Presence can do on the real page. No session, no sends: a
// press only marks its row, so the spec reads layout and focus, never air. A scene's Ready (AC-8) is
// the real rule over the harness's own air, and every command it sends is kept in `sent`, so the
// spec can count them; `failNext` makes the next command refused.

import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { Show } from '../../model/shows';
import type { SceneRow } from '../../control/obsSceneRows';
import { createSourceStatusStore } from '../../control/sheetSource';
import { createDockPresses } from '../../control/dockPress';
import { noOfferWords, type DockUpdateOffer } from '../../control/dockUpdate';
import type { PanelAnswerState } from '../control/PanelControl';
import LiveDock from './LiveDock';
import { obsScenesOf } from '../../model/obsScenes';
import { sceneReadyViews, sendSceneReady } from '../../control/sceneReady';
import { switchQuestion } from '../../control/dockPick';
import '../../styles/index.css';

const PANEL: PanelAnswerState = {
  on: false,
  status: null,
  last: null,
  paired: false,
  holder: null,
  oldRelay: false,
  companion: null,
  useHere: () => {},
  refresh: () => {},
  feed: () => {},
} as unknown as PanelAnswerState;

/** Mount the dock into `el` for `show`; `positions` gives each scene's reported OBS position. */
export function mountLiveDock(el: HTMLElement, show: Show, scenes: readonly { id: string; name: string }[]) {
  const root = createRoot(el);
  const store = createSourceStatusStore();
  const presses = createDockPresses({ now: () => Date.now(), setTimeout: (run, ms) => window.setTimeout(run, ms), clearTimeout: (t) => window.clearTimeout(t as number) });
  const onAir = new Set<string>();
  let positions: Record<string, SceneRow['obs']> = {};
  let instances: Record<string, { loaded: number; seen: string[] }> = {};
  const rows = (): SceneRow[] =>
    scenes.map((s, i) => ({ id: s.id, name: s.name, tone: 'ok', state: 'Ready', ...(i === 0 ? health : null), obs: positions[s.id] ?? null, seen: instances[s.id]?.seen ?? [], loaded: instances[s.id]?.loaded ?? 1, gone: [] }) as unknown as SceneRow);
  /** Each scene's graphics, its shared mark and its on-demand graphics, as a publish carries them. */
  const published = obsScenesOf(show);
  const nameOf = (cueId: string) => show.graphics.find((g) => g.id === show.cues?.find((c) => c.id === cueId)?.sourceId)?.name ?? cueId;
  const liveCue = (): Record<string, string> => Object.fromEntries([...onAir].map((id) => [nameOf(id), id]));
  /** How often each graphic was taken or put out: its `tookAt`, so sceneJoin.ts `airMark` moves. */
  const moves = new Map<string, number>();
  const move = (cueId: string) => moves.set(nameOf(cueId), (moves.get(nameOf(cueId)) ?? 0) + 1);
  const views = () =>
    sceneReadyViews({
      scenes: published,
      published,
      productionPublished: true,
      positions: new Map(Object.entries(positions)),
      air: { liveCue: liveCue(), tookAt: Object.fromEntries(moves) },
    });
  const sent: string[] = [];
  let failNext = false;
  /** The permanent link's switch (AC-9): the refusal the page would give, the list, and where the
   *  dock asked to go. */
  let refusal: string | null = null;
  let noLinks = false;
  /** Late presses (AC-13), and the scene rows: a tone and state for the first, or no rows at all. */
  let late: { words: string; why: string } | null = null;
  let health: { tone: SceneRow['tone']; state: string } | null = { tone: 'ok', state: 'Ready' };
  /** Not known yet whether the show is published (#4989), or known and not. */
  let checking: string | null = null;
  let isPublished = true;
  let panel = PANEL;
  const switchedTo: string[] = [];
  /** Update's place (AC-12): what it offers, the line over it, and the cues it was pressed for. */
  let update: DockUpdateOffer | null = null;
  let noUpdate = noOfferWords([]);
  let cardLine: string | null = null;
  const updated: string[] = [];
  /** Some graphic has live controls, and none is pinned. */
  let pinnable = false;
  const choices = [
    { id: show.id, name: show.name, teamId: null, owner: 'Personal' },
    { id: 'p2', name: 'Morning Show', teamId: 't1', owner: 'Studio team' },
  ];
  const render = () =>
    flushSync(() =>
      root.render(
        <LiveDock
          show={show}
          setShows={() => {}}
          store={store}
          currentMatch={{ get: () => null, pick: () => {} }}
          ownReaders={[]}
          panel={panel}
          published={isPublished}
          checking={checking}
          owner="Personal"
          selected={null}
          note={null}
          now={Date.now()}
          rows={health && rows()}
          scenes={scenes}
          cueOnAir={(cue) => onAir.has(cue.id)}
          takeRefusal={() => checking}
          presses={presses}
          onPress={(cueId, action) => {
            void presses.press(cueId, action, { onAir: onAir.has(cueId), takeRefusal: null }, async () => {
              if (action === 'take') onAir.add(cueId);
              else onAir.delete(cueId);
              move(cueId);
              render();
              return { ok: true, note: '' };
            });
          }}
          ready={views()}
          onReady={async (sceneId, key) => {
            const scene = scenes.find((s) => s.id === sceneId)!;
            await sendSceneReady(
              {
                view: () => views().get(sceneId),
                record: () => show,
                cueOnAir: (graphic) => show.cues?.find((c) => c.id === liveCue()[graphic]) ?? null,
                press: async (cue, action) => {
                  sent.push(`${action} ${nameOf(cue.id)}`);
                  if (failNext) {
                    failNext = false;
                    return { ok: false, note: 'refused' };
                  }
                  if (action === 'take') onAir.add(cue.id);
                  else onAir.delete(cue.id);
                  move(cue.id);
                  render();
                  return { ok: true, note: null };
                },
                live: () => true,
                stops: () => 0,
              },
              scene,
              key,
            );
            render();
          }}
          update={update}
          noUpdate={noUpdate}
          onUpdate={(offer) => updated.push(offer.cueId)}
          cardLine={cardLine}
          pinnable={pinnable}
          deadlineValue={() => null}
          writeDeadline={() => {}}
          noLinks={noLinks}
          late={late}
          switcher={{
            choices,
            refresh: () => {},
            refusal: () => refusal,
            question: (to) => switchQuestion(show.name, to.name, onAir.size),
            confirm: (to) => {
              if (refusal) return refusal;
              switchedTo.push(to.id);
              return null;
            },
          }}
        />,
      ),
    );
  render();
  return {
    /** Move the reported OBS positions, as a cut does, and draw at once. */
    cut(next: Record<string, SceneRow['obs']>) {
      positions = next;
      render();
    },
    /** Each scene link's instances and history, as Presence would report them. */
    report(next: Record<string, { loaded: number; seen: string[] }>) {
      instances = next;
      render();
    },
    /** What the dock knows of the publication. */
    publication(next: { published: boolean; checking: string | null }) {
      ({ published: isPublished, checking } = next);
      render();
    },
    /** Take or put out a cue as another screen would: its air moves. */
    air(cueId: string, on: boolean) {
      if (on) onAir.add(cueId);
      else onAir.delete(cueId);
      move(cueId);
      render();
    },
    /** Why a switch is refused from now on (null: allowed), drawn at once as the page's clock would. */
    refuseSwitch(why: string | null) {
      refusal = why;
      render();
    },
    /** The panel lease as other pages take and let go of it: this page answers, another holds it, or none. */
    panel(state: 'here' | 'held' | 'off') {
      panel = { ...PANEL, on: state === 'here', holder: state === 'held' ? 'The production page' : null };
      render();
    },
    /** No link of the production reports. */
    noLinks(on: boolean) {
      noLinks = on;
      render();
    },
    /** What the line about the outputs has to say, all of it at once. */
    outputs(next: { late: boolean; noLinks: boolean; health: { tone: SceneRow['tone']; state: string } | null }) {
      late = next.late ? { words: 'Commands slow', why: 'Commands may arrive up to 30 s late' } : null;
      ({ noLinks, health } = next);
      render();
    },
    /** What Update's place offers or says instead, and the last press's line. */
    offerUpdate(next: { offer: DockUpdateOffer | null; none?: string; line: string | null }) {
      update = next.offer;
      noUpdate = next.none ?? noOfferWords([]);
      cardLine = next.line;
      render();
    },
    /** The production has live controls that nobody pinned. */
    pinnable(on: boolean) {
      pinnable = on;
      render();
    },
    updated: () => [...updated],
    /** The productions the dock switched to. */
    switchedTo: () => [...switchedTo],
    /** The commands Ready sent, in order. */
    sent: () => [...sent],
    /** The next command Ready sends is refused. */
    failNext() {
      failNext = true;
    },
    unmount: () => root.unmount(),
  };
}
