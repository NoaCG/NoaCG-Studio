import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { ShowCue } from '../../model/shows';
import { allOutTitle } from '../../control/allOut';
import { dockRow, type DockAction, type DockPresses } from '../../control/dockPress';
import { liveArm, type ReadyView } from '../../control/sceneReady';
import type { RundownRun, SceneBeside } from '../../control/operate';
import { obsWords } from '../../control/obsSceneRows';
import BrandLogo from '../BrandLogo';
import { DockCue, ReadyLine, useReadyPresses } from './LiveDock';
import './LiveDock.css';
import './Operate.css';

/**
 * OPERATE, `#/operate/<id>`: the production page drawn for running a show from its scenes. Every
 * scene's picture with its graphics' Outs on the left (./Multiview.tsx), PREVIEW and the
 * rundown on the right. Props only: the page hands it what it shows and its own verbs, so nothing here
 * decides what airs. Preparing the show stays on the production page.
 */
export default function Operate({ name, published, connection, monitors, text, scene, rundown, jump, cues, cueOnAir, takeRefusal, presses, onPress, selected, onSelect, ready, onReady, now, note, question, stillSending, onStopSending, onAllOut, allOutEnabled, allOutKeeps, clearing, productionHref }: {
  name: string;
  published: boolean;
  /** Why the page may not be showing what is on air, or null while it follows it. */
  connection: string | null;
  /** The scenes and PREVIEW (./PlayoutMonitors.tsx), placed by this page's grid. */
  monitors: ReactNode;
  /** The text of the cue on PREVIEW (./OperateText.tsx). */
  text: ReactNode;
  scene: SceneBeside | null;
  rundown: readonly RundownRun[];
  /** Counts the clicks on a picture. Only those bring its cues into view: nothing else moves a Take. */
  jump: number;
  /** Every cue of the rundown: a press is followed whichever scene is on show. */
  cues: readonly ShowCue[];
  cueOnAir: (cue: ShowCue) => boolean;
  takeRefusal: (cue: ShowCue) => string | null;
  presses: DockPresses;
  onPress: (cueId: string, action: DockAction) => void;
  /** The cue on PREVIEW. */
  selected: string | null;
  onSelect: (cueId: string) => void;
  ready?: ReadonlyMap<string, ReadyView>;
  onReady: (sceneId: string, key: string) => Promise<void>;
  now: number;
  note: string | null;
  /** The question before a Take airs our sample name, in the note's place (SampleNameQuestion.tsx). */
  question?: ReactNode;
  stillSending: boolean;
  onStopSending: () => void;
  onAllOut: () => void;
  allOutEnabled: boolean;
  /** The production has scene graphics, which All out leaves on. */
  allOutKeeps: boolean;
  clearing: boolean;
  productionHref: string;
}) {
  const { arm, readying, pressReady } = useReadyPresses(ready, onReady);
  const marks = useSyncExternalStore(presses.subscribe, presses.get);
  useEffect(() => {
    if (marks.size === 0) return;
    presses.reconcile((cueId) => {
      const cue = cues.find((c) => c.id === cueId);
      return cue ? cueOnAir(cue) : null;
    });
  });
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[data-in-scene]')?.scrollIntoView({ block: 'start' });
  }, [jump]);
  const inScene = new Set(scene?.cues.map((c) => c.id));
  const view = scene ? ready?.get(scene.id) : undefined;
  const mark = scene?.obs === 'program' || scene?.obs === 'preview' ? scene.obs : null;
  return (
    <div className="operate" data-testid="operate">
      <header className="operate-head">
        <a className="brand brand-home" href="/" title="NoaCG Studio front page">
          <BrandLogo size={24} />
        </a>
        <strong className="operate-title" title={name} data-testid="operate-title">{name}</strong>
        {!published && <span className="operate-state" data-testid="operate-unpublished">Not published</span>}
        {connection && <span className="operate-state status-bad" data-testid="operate-connection">{connection}</span>}
        {/* The page's own words, in a place that never changes size: no control moves for them. */}
        {question}
        {(!question || (note && !note.startsWith('✓'))) && <span className={`operate-note ${note?.startsWith('✓') ? 'status-ok' : 'status-bad'}`} role="status" title={note ?? undefined} data-testid="production-note">{note}</span>}
        {stillSending && (
          <button type="button" onClick={onStopSending} data-testid="stop-sending">Stop sending</button>
        )}
        <a className="operate-link" href={productionHref} data-testid="operate-production">Production page</a>
        <button type="button" className="pd-allout" onClick={onAllOut} disabled={!allOutEnabled} title={allOutTitle(allOutKeeps)} data-testid="verb-out-all">
          {clearing ? 'Clearing…' : '■ All out'}
        </button>
      </header>
      <main className="operate-body">
        {monitors}
        {text}
        <section className={`operate-cues${mark ? ` operate-cues--${mark}` : ''}`} data-testid="operate-cues" data-scene={scene?.id}>
          {scene && (
            <>
              <div className="operate-cues-head">
                <h2 title={scene.name}>{scene.name}</h2>
                {scene.obs && <span className="operate-obs">{obsWords(scene.obs)}</span>}
              </div>
              {view && <ReadyLine view={view} armed={!!liveArm(arm, scene.id, view.key)} sending={readying.has(scene.id)} onPress={() => pressReady(scene.id, view)} />}
            </>
          )}
          <div ref={list} className="operate-cue-list" data-testid="operate-rundown">
            {rundown.length === 0 && <p className="hint">No graphics in the rundown.</p>}
            {rundown.map((run) => (
              <div key={run.cues[0].id} className={run.folder ? 'operate-run operate-run--folder' : 'operate-run'} data-in-scene={run.cues.some((c) => inScene.has(c.id)) || undefined}>
                {run.folder && <h3 title={run.folder}>{run.folder}</h3>}
                {run.cues.map((cue) => {
                  const onAir = cueOnAir(cue);
                  return (
                    <DockCue
                      key={cue.id}
                      cue={cue}
                      onAir={onAir}
                      takeRefusal={takeRefusal(cue)}
                      row={dockRow(marks.get(cue.id), onAir, now)}
                      onPress={onPress}
                      selected={cue.id === selected}
                      onSelect={onSelect}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
