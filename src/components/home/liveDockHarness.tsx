// THE LIVE DOCK ON A BLANK PAGE, for its layout spec (e2e/live-dock-layout.spec.ts,
// obs-scene-operations AC-4). Nothing in the app imports this. It mounts the real LiveDock with the
// real control modules over a record the spec gives, and lets the spec move each scene's reported
// OBS position, which only a backend's Presence can do on the real page. No session, no sends: a
// press only marks its row, so the spec reads layout and focus, never air.

import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { Show } from '../../model/shows';
import type { SceneRow } from '../../control/obsSceneRows';
import { createSourceStatusStore } from '../../control/sheetSource';
import { createDockPresses } from '../../control/dockPress';
import type { PanelAnswerState } from '../control/PanelControl';
import LiveDock from './LiveDock';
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
  const rows = (): SceneRow[] =>
    scenes.map((s) => ({ id: s.id, name: s.name, tone: 'ok', state: 'Ready', obs: positions[s.id] ?? null, seen: [], loaded: 1, gone: [] }) as unknown as SceneRow);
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
              render();
              return { ok: true, note: '' };
            });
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
    unmount: () => root.unmount(),
  };
}
