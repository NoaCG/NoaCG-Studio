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
import type { PanelAnswerState } from '../control/PanelControl';
import LiveDock from './LiveDock';
import { obsScenesOf } from '../../model/obsScenes';
import { readyView, sendReady } from '../../control/sceneReady';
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
    scenes.map((s) => ({ id: s.id, name: s.name, tone: 'ok', state: 'Ready', obs: positions[s.id] ?? null, seen: instances[s.id]?.seen ?? [], loaded: instances[s.id]?.loaded ?? 1, gone: [] }) as unknown as SceneRow);
  /** Each scene's graphics, its shared mark and its on-demand graphics, as a publish carries them. */
  const published = obsScenesOf(show);
  const cueOf = (graphic: string) => show.cues?.find((c) => show.graphics.find((g) => g.id === c.sourceId)?.name === graphic) ?? null;
  const liveCue = (): Record<string, string> => Object.fromEntries([...onAir].map((id) => [show.graphics.find((g) => g.id === show.cues?.find((c) => c.id === id)?.sourceId)?.name ?? id, id]));
  /** How often each graphic was taken or put out: its air mark, as sceneJoin.ts `airMark` moves. */
  const moves = new Map<string, number>();
  const move = (cueId: string) => {
    const graphic = show.graphics.find((g) => g.id === show.cues?.find((c) => c.id === cueId)?.sourceId)?.name ?? cueId;
    moves.set(graphic, (moves.get(graphic) ?? 0) + 1);
  };
  const views = () =>
    new Map(
      published.map((s) => [
        s.id,
        readyView(s.id, s.graphics, new Set(s.onDemand ?? []), liveCue(), positions[s.id] ?? null, true, s.graphics.map((g) => `${liveCue()[g] ?? ''}@${moves.get(g) ?? 0}`)),
      ]),
    );
  const sent: string[] = [];
  let failNext = false;
  const render = () =>
    flushSync(() =>
      root.render(
        <LiveDock
          show={show}
          setShows={() => {}}
          store={store}
          currentMatch={{ get: () => null, pick: () => {} }}
          ownReaders={[]}
          panel={PANEL}
          published
          owner="Personal"
          selected={null}
          note={null}
          now={Date.now()}
          rows={rows()}
          scenes={scenes}
          cueOnAir={(cue) => onAir.has(cue.id)}
          takeRefusal={() => null}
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
            const view = views().get(sceneId);
            if (!view || view.key !== key) return;
            await sendReady(
              {
                live: () => true,
                send: async (step) => {
                  const cue = step.action === 'take' ? cueOf(step.graphic) : (show.cues?.find((c) => c.id === liveCue()[step.graphic]) ?? null);
                  sent.push(`${step.action} ${step.graphic}`);
                  if (!cue || failNext) {
                    failNext = false;
                    return { ok: false, note: 'refused' };
                  }
                  if (step.action === 'take') onAir.add(cue.id);
                  else onAir.delete(cue.id);
                  move(cue.id);
                  render();
                  return { ok: true, note: null };
                },
              },
              view.steps,
            );
            render();
          }}
          deadlineValue={() => null}
          writeDeadline={() => {}}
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
    /** Take or put out a cue as another screen would: its air moves. */
    air(cueId: string, on: boolean) {
      if (on) onAir.add(cueId);
      else onAir.delete(cueId);
      move(cueId);
      render();
    },
    /** The commands Ready sent, in order. */
    sent: () => [...sent],
    /** The next command Ready sends is refused. */
    failNext() {
      failNext = true;
    },
    unmount: () => root.unmount(),
  };
}
